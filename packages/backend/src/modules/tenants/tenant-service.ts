import {
  Prisma,
  type PrismaClient,
  type Tenant,
  type User,
  type TenantDocument,
} from '@prisma/client';
import { prisma } from '@lib/prisma';
import { yearlyReference } from '@lib/yearly-reference';
import { auditService } from '@modules/audit/audit.service';
import {
  NotFoundError,
  ConflictError,
  ValidationError,
} from '@middleware/error-handler';
import { ActorType } from '@modules/audit/audit.types';
import type {
  TenantListParams,
  TenantResponse,
  CreateTenantRequest,
  UpdateTenantRequest,
  PaginatedTenants,
  CreateTenantDocumentRequest,
  TenantDocumentResponse,
  LinkAccountRequest,
  TenantStatus,
} from './tenant-schemas';

export interface TenantWithRelations extends TenantResponse {}

export class TenantService {
  constructor(private readonly client: PrismaClient) {}

  private normalizePhoneNumber(phone: string): string {
    const compact = phone.replace(/[\s().-]/g, '');
    const international = compact.startsWith('+')
      ? compact
      : compact.startsWith('00')
        ? '+' + compact.slice(2)
        : /^0\d{9}$/.test(compact)
          ? '+254' + compact.slice(1)
          : /^[17]\d{8}$/.test(compact)
            ? '+254' + compact
            : /^254\d{9}$/.test(compact)
              ? '+' + compact
              : '';
    if (
      !/^\+[1-9]\d{7,14}$/.test(international) ||
      (international.startsWith('+254') &&
        !/^\+254[1-9]\d{8}$/.test(international))
    ) {
      throw new ValidationError(
        'Enter a valid Kenyan or international phone number'
      );
    }
    return international;
  }

  private async generateTenantReference(
    tx: Prisma.TransactionClient
  ): Promise<string> {
    const year = new Date().getUTCFullYear();
    return yearlyReference('TEN', year, () => tx.tenantReferenceCounter.upsert({
      where: { year },
      create: { year, value: 1 },
      update: { value: { increment: 1 } },
    }));
  }

  async listTenants(params: TenantListParams): Promise<PaginatedTenants> {
    const {
      page = 1,
      limit = 20,
      search,
      status,
      identificationType,
      sort = 'newest',
    } = params;
    const skip = (page - 1) * limit;

    const where: Prisma.TenantWhereInput = {};

    if (search) {
      const nameTerms = search.trim().split(/\s+/);
      where.OR = [
        { reference: { contains: search, mode: 'insensitive' } },
        { firstName: { contains: search, mode: 'insensitive' } },
        { middleName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
        { phoneNumber: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { identificationNumber: { equals: search } },
        ...(nameTerms.length > 1
          ? [{ AND: nameTerms.map((term) => ({
              OR: (['firstName', 'middleName', 'lastName'] as const).map((field) => ({
                [field]: { contains: term, mode: 'insensitive' as const },
              })),
            })) }]
          : []),
      ];
    }

    if (status) {
      where.status = status;
    }

    if (identificationType) {
      where.identificationType = identificationType;
    }

    const [tenants, total] = await Promise.all([
      this.client.tenant.findMany({
        where,
        skip,
        take: limit,
        orderBy:
          sort === 'name'
            ? [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }]
            : [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.client.tenant.count({ where }),
    ]);

    return {
      tenants: tenants.map((tenant) => ({
        id: tenant.id,
        reference: tenant.reference,
        firstName: tenant.firstName,
        middleName: tenant.middleName,
        lastName: tenant.lastName,
        email: tenant.email,
        phoneNumber: tenant.phoneNumber,
        status: tenant.status,
        createdAt: tenant.createdAt.toISOString(),
      })),
      total,
      page,
      limit,
    };
  }

  async getOwnProfile(userId: string) {
    const tenant = await this.client.tenant.findUnique({
      where: { userId },
      select: {
        reference: true,
        firstName: true,
        middleName: true,
        lastName: true,
        email: true,
        phoneNumber: true,
      },
    });
    if (!tenant) throw new NotFoundError('Linked tenant profile');
    return tenant;
  }

  async getTenantById(tenantId: string): Promise<TenantWithRelations> {
    const tenant = await this.client.tenant.findUnique({
      where: { id: tenantId },
      include: {
        user: {
          select: { id: true, email: true, fullName: true },
        },
        documents: {
          select: {
            id: true,
            tenantId: true,
            documentType: true,
            fileName: true,
            storageKey: true,
            contentType: true,
            sizeBytes: true,
            uploadedBy: true,
            createdAt: true,
          },
        },
      },
    });

    if (!tenant) {
      throw new NotFoundError('Tenant', tenantId);
    }

    return this.mapTenant(tenant);
  }

  async listHistory(tenantId: string) {
    const tenant = await this.client.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true },
    });
    if (!tenant) throw new NotFoundError('Tenant', tenantId);
    return this.client.auditLog.findMany({
      where: { entity: 'Tenant', entityId: tenantId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
      select: { id: true, action: true, createdAt: true },
    });
  }

  async createTenant(
    data: CreateTenantRequest,
    requestId: string,
    actorId: string
  ): Promise<TenantWithRelations> {
    return this.client.$transaction((tx) => this.createTenantInTransaction(tx, data, requestId, actorId));
  }

  async createTenantInTransaction(
    tx: Prisma.TransactionClient,
    data: CreateTenantRequest,
    requestId: string,
    actorId: string
  ): Promise<TenantWithRelations> {
    const reference = await this.generateTenantReference(tx);
    const normalizedPhone = this.normalizePhoneNumber(data.phoneNumber);
    const normalizedAltPhone = data.alternativePhone
      ? this.normalizePhoneNumber(data.alternativePhone)
      : null;

    if (data.email) {
      const existing = await tx.tenant.findFirst({
        where: { email: data.email.toLowerCase() },
      });
      if (existing) {
        throw new ConflictError('Tenant with this email already exists');
      }
    }

    const existingPhone = await tx.tenant.findFirst({
      where: { phoneNumber: normalizedPhone },
    });
    if (existingPhone) {
      throw new ConflictError('Tenant with this phone number already exists');
    }

    if (data.identificationNumber && data.identificationType) {
      const existingId = await tx.tenant.findFirst({
        where: {
          identificationNumber: data.identificationNumber,
          identificationType: data.identificationType,
          identificationCountry: data.identificationCountry ?? null,
        },
      });
      if (existingId) {
        throw new ConflictError(
          `Tenant with this ${data.identificationType} number already exists`
        );
      }
    }

    const tenant = await tx.tenant.create({
      data: {
        reference,
        firstName: data.firstName,
        middleName: data.middleName ?? null,
        lastName: data.lastName,
        email: data.email?.toLowerCase() ?? null,
        phoneNumber: normalizedPhone,
        alternativePhone: normalizedAltPhone,
        identificationType: data.identificationType ?? null,
        identificationNumber: data.identificationNumber ?? null,
        identificationCountry: data.identificationCountry ?? null,
        dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : null,
        occupation: data.occupation ?? null,
        employer: data.employer ?? null,
        postalAddress: data.postalAddress ?? null,
        physicalAddress: data.physicalAddress ?? null,
        emergencyContactName: data.emergencyContactName ?? null,
        emergencyContactPhone: data.emergencyContactPhone
          ? this.normalizePhoneNumber(data.emergencyContactPhone)
          : null,
        emergencyContactRelationship:
          data.emergencyContactRelationship ?? null,
        nextOfKinName: data.nextOfKinName ?? null,
        nextOfKinPhone: data.nextOfKinPhone
          ? this.normalizePhoneNumber(data.nextOfKinPhone)
          : null,
        nextOfKinRelationship: data.nextOfKinRelationship ?? null,
        notes: data.notes ?? null,
        createdBy: actorId,
        updatedBy: actorId,
      },
    });

    await auditService.logInTransaction(tx, {
      requestId,
      userId: actorId,
      actorType: ActorType.USER,
      action: 'TENANT_CREATED',
      entity: 'Tenant',
      entityId: tenant.id,
      newValues: { reference: tenant.reference, status: tenant.status },
      metadata: { createdBy: actorId },
    });

    return this.mapTenant(tenant);
  }

  async updateTenant(
    tenantId: string,
    data: UpdateTenantRequest,
    requestId: string,
    actorId: string
  ): Promise<TenantWithRelations> {
    const existing = await this.client.tenant.findUnique({
      where: { id: tenantId },
    });

    if (!existing) {
      throw new NotFoundError('Tenant', tenantId);
    }

    if (data.email !== undefined && data.email !== existing.email) {
      if (data.email) {
        const duplicate = await this.client.tenant.findFirst({
          where: { id: { not: tenantId }, email: data.email.toLowerCase() },
        });
        if (duplicate) {
          throw new ConflictError('Tenant with this email already exists');
        }
      }
    }

    if (
      data.phoneNumber !== undefined &&
      data.phoneNumber !== existing.phoneNumber
    ) {
      const normalizedPhone = this.normalizePhoneNumber(data.phoneNumber);
      const duplicate = await this.client.tenant.findFirst({
        where: { id: { not: tenantId }, phoneNumber: normalizedPhone },
      });
      if (duplicate) {
        throw new ConflictError('Tenant with this phone number already exists');
      }
    }

    const identificationType =
      data.identificationType === undefined
        ? existing.identificationType
        : data.identificationType;
    const identificationNumber =
      data.identificationNumber === undefined
        ? existing.identificationNumber
        : data.identificationNumber;
    const identificationCountry =
      data.identificationCountry === undefined
        ? existing.identificationCountry
        : data.identificationCountry;
    const identificationChanged =
      identificationNumber !== existing.identificationNumber ||
      identificationType !== existing.identificationType ||
      identificationCountry !== existing.identificationCountry;
    if (
      identificationChanged &&
      (Boolean(identificationType) !== Boolean(identificationNumber) ||
        Boolean(identificationCountry) !== Boolean(identificationNumber))
    ) {
      throw new ValidationError(
        'Identification type, issuing country and number must be provided together'
      );
    }
    if (identificationNumber && identificationType && identificationChanged) {
      const duplicate = await this.client.tenant.findFirst({
        where: {
          id: { not: tenantId },
          identificationNumber,
          identificationType,
          identificationCountry,
        },
      });
      if (duplicate)
        throw new ConflictError(
          'A tenant with these identification details already exists'
        );
    }

    return this.client.$transaction(async (tx) => {
      const tenant = await tx.tenant.update({
        where: { id: tenantId },
        data: {
          firstName:
            data.firstName === undefined ? existing.firstName : data.firstName,
          middleName:
            data.middleName === undefined
              ? existing.middleName
              : data.middleName,
          lastName:
            data.lastName === undefined ? existing.lastName : data.lastName,
          email:
            data.email === undefined
              ? existing.email
              : (data.email?.toLowerCase() ?? null),
          phoneNumber: data.phoneNumber
            ? this.normalizePhoneNumber(data.phoneNumber)
            : existing.phoneNumber,
          alternativePhone:
            data.alternativePhone === undefined
              ? existing.alternativePhone
              : data.alternativePhone
                ? this.normalizePhoneNumber(data.alternativePhone)
                : null,
          identificationType,
          identificationNumber,
          identificationCountry,
          dateOfBirth:
            data.dateOfBirth === undefined
              ? existing.dateOfBirth
              : data.dateOfBirth
                ? new Date(data.dateOfBirth)
                : null,
          occupation:
            data.occupation === undefined
              ? existing.occupation
              : data.occupation,
          employer:
            data.employer === undefined ? existing.employer : data.employer,
          postalAddress:
            data.postalAddress === undefined
              ? existing.postalAddress
              : data.postalAddress,
          physicalAddress:
            data.physicalAddress === undefined
              ? existing.physicalAddress
              : data.physicalAddress,
          emergencyContactName:
            data.emergencyContactName === undefined
              ? existing.emergencyContactName
              : data.emergencyContactName,
          emergencyContactPhone:
            data.emergencyContactPhone === undefined
              ? existing.emergencyContactPhone
              : data.emergencyContactPhone
                ? this.normalizePhoneNumber(data.emergencyContactPhone)
                : null,
          emergencyContactRelationship:
            data.emergencyContactRelationship === undefined
              ? existing.emergencyContactRelationship
              : data.emergencyContactRelationship,
          nextOfKinName:
            data.nextOfKinName === undefined
              ? existing.nextOfKinName
              : data.nextOfKinName,
          nextOfKinPhone:
            data.nextOfKinPhone === undefined
              ? existing.nextOfKinPhone
              : data.nextOfKinPhone
                ? this.normalizePhoneNumber(data.nextOfKinPhone)
                : null,
          nextOfKinRelationship:
            data.nextOfKinRelationship === undefined
              ? existing.nextOfKinRelationship
              : data.nextOfKinRelationship,
          notes: data.notes === undefined ? existing.notes : data.notes,
          updatedBy: actorId,
        },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: 'TENANT_UPDATED',
        entity: 'Tenant',
        entityId: tenantId,
        metadata: { updatedBy: actorId, changedFields: Object.keys(data) },
      });

      return this.mapTenant(tenant);
    });
  }

  async updateTenantStatus(
    tenantId: string,
    status: TenantStatus,
    requestId: string,
    actorId: string
  ): Promise<TenantWithRelations> {
    const existing = await this.client.tenant.findUnique({
      where: { id: tenantId },
    });

    if (!existing) {
      throw new NotFoundError('Tenant', tenantId);
    }

    const oldStatus = existing.status;

    if (oldStatus === status) {
      return this.getTenantById(tenantId);
    }

    if (oldStatus === 'ARCHIVED' && status !== 'ARCHIVED') {
      throw new ValidationError('Cannot change status of archived tenant');
    }

    if (oldStatus === 'BLACKLISTED' && status === 'ACTIVE') {
      throw new ValidationError('Cannot directly activate blacklisted tenant');
    }

    return this.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${tenantId} FOR UPDATE`;
      if (status === 'ARCHIVED' && await tx.lease.findFirst({
        where: { tenantId, status: { in: ['ACTIVE', 'SCHEDULED'] } }, select: { id: true },
      })) throw new ConflictError('A tenant with a committed lease cannot be archived');
      const tenant = await tx.tenant.update({
        where: { id: tenantId, status: oldStatus },
        data: { status, updatedBy: actorId },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: `TENANT_${status}`,
        entity: 'Tenant',
        entityId: tenantId,
        oldValues: { status: oldStatus },
        newValues: { status },
        metadata: { updatedBy: actorId },
      });

      return this.mapTenant(tenant);
    });
  }

  async listTenantDocuments(
    tenantId: string,
    params: { page?: number; limit?: number } = {}
  ): Promise<{
    documents: TenantDocumentResponse[];
    total: number;
    page: number;
    limit: number;
  }> {
    const { page = 1, limit = 20 } = params;
    const skip = (page - 1) * limit;

    const tenant = await this.client.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true },
    });

    if (!tenant) {
      throw new NotFoundError('Tenant', tenantId);
    }

    const [documents, total] = await Promise.all([
      this.client.tenantDocument.findMany({
        where: { tenantId },
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.client.tenantDocument.count({ where: { tenantId } }),
    ]);

    return {
      documents: documents.map((doc) => ({
        id: doc.id,
        tenantId: doc.tenantId,
        documentType: doc.documentType,
        fileName: doc.fileName,
        contentType: doc.contentType,
        sizeBytes: doc.sizeBytes,
        uploadedBy: doc.uploadedBy,
        createdAt: doc.createdAt.toISOString(),
      })),
      total,
      page,
      limit,
    };
  }

  async createTenantDocument(
    tenantId: string,
    data: CreateTenantDocumentRequest,
    requestId: string,
    actorId: string
  ): Promise<TenantDocumentResponse> {
    const tenant = await this.client.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true },
    });

    if (!tenant) {
      throw new NotFoundError('Tenant', tenantId);
    }

    return this.client.$transaction(async (tx) => {
      const document = await tx.tenantDocument.create({
        data: {
          tenantId,
          documentType: data.documentType,
          fileName: data.fileName,
          storageKey: data.storageKey,
          contentType: data.contentType,
          sizeBytes: data.sizeBytes,
          uploadedBy: actorId,
        },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: 'TENANT_DOCUMENT_CREATED',
        entity: 'TenantDocument',
        entityId: document.id,
        newValues: {
          id: document.id,
          tenantId: document.tenantId,
          documentType: document.documentType,
          sizeBytes: document.sizeBytes,
        },
        metadata: { uploadedBy: actorId },
      });

      return {
        id: document.id,
        tenantId: document.tenantId,
        documentType: document.documentType,
        fileName: document.fileName,
        contentType: document.contentType,
        sizeBytes: document.sizeBytes,
        uploadedBy: document.uploadedBy,
        createdAt: document.createdAt.toISOString(),
      };
    });
  }

  async deleteTenantDocument(
    tenantId: string,
    documentId: string,
    requestId: string,
    actorId: string
  ): Promise<void> {
    const document = await this.client.tenantDocument.findFirst({
      where: { id: documentId, tenantId },
    });

    if (!document) {
      throw new NotFoundError('TenantDocument', documentId);
    }

    await this.client.$transaction(async (tx) => {
      await tx.tenantDocument.delete({
        where: { id: documentId },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: 'TENANT_DOCUMENT_DELETED',
        entity: 'TenantDocument',
        entityId: documentId,
        oldValues: {
          id: document.id,
          tenantId: document.tenantId,
          documentType: document.documentType,
        },
        metadata: { deletedBy: actorId },
      });
    });
  }

  async linkAccount(
    tenantId: string,
    data: LinkAccountRequest,
    requestId: string,
    actorId: string
  ): Promise<TenantWithRelations> {
    const tenant = await this.client.tenant.findUnique({
      where: { id: tenantId },
    });

    if (!tenant) {
      throw new NotFoundError('Tenant', tenantId);
    }

    if (tenant.userId) {
      throw new ConflictError('Tenant already has a linked user account');
    }

    const user = await this.client.user.findUnique({
      where: { id: data.userId },
    });

    if (!user) {
      throw new NotFoundError('User', data.userId);
    }

    if (user.status !== 'ACTIVE') {
      throw new ValidationError('Cannot link to inactive user account');
    }

    const existingTenant = await this.client.tenant.findUnique({
      where: { userId: data.userId },
    });

    if (existingTenant) {
      throw new ConflictError(
        'User account is already linked to another tenant'
      );
    }

    return this.client
      .$transaction(async (tx) => {
        const result = await tx.tenant.updateMany({
          where: { id: tenantId, userId: null },
          data: { userId: data.userId, updatedBy: actorId },
        });
        if (!result.count)
          throw new ConflictError('Tenant already has a linked user account');
        const updatedTenant = await tx.tenant.findUniqueOrThrow({
          where: { id: tenantId },
          include: {
            user: { select: { id: true, email: true, fullName: true } },
          },
        });

        await auditService.logInTransaction(tx, {
          requestId,
          userId: actorId,
          actorType: ActorType.USER,
          action: 'TENANT_ACCOUNT_LINKED',
          entity: 'Tenant',
          entityId: tenantId,
          oldValues: { userId: tenant.userId },
          newValues: { userId: data.userId },
          metadata: { linkedBy: actorId },
        });

        return this.mapTenant(updatedTenant);
      })
      .catch((error: unknown) => {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === 'P2002' || error.code === 'P2025')
        ) {
          throw new ConflictError(
            'The tenant or user account was already linked'
          );
        }
        throw error;
      });
  }

  async unlinkAccount(
    tenantId: string,
    requestId: string,
    actorId: string
  ): Promise<TenantWithRelations> {
    const tenant = await this.client.tenant.findUnique({
      where: { id: tenantId },
    });

    if (!tenant) {
      throw new NotFoundError('Tenant', tenantId);
    }

    if (!tenant.userId) {
      throw new ValidationError('Tenant does not have a linked user account');
    }

    const oldUserId = tenant.userId;

    return this.client.$transaction(async (tx) => {
      const updatedTenant = await tx.tenant.update({
        where: { id: tenantId, userId: oldUserId },
        data: { userId: null, updatedBy: actorId },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: 'TENANT_ACCOUNT_UNLINKED',
        entity: 'Tenant',
        entityId: tenantId,
        oldValues: { userId: oldUserId },
        newValues: { userId: null },
        metadata: { unlinkedBy: actorId },
      });

      return this.mapTenant(updatedTenant);
    });
  }

  private mapTenant(
    tenant: Tenant & {
      user?: Pick<User, 'id' | 'email' | 'fullName'> | null;
      documents?: TenantDocument[];
    }
  ): TenantResponse {
    return {
      id: tenant.id,
      reference: tenant.reference,
      firstName: tenant.firstName,
      middleName: tenant.middleName,
      lastName: tenant.lastName,
      email: tenant.email,
      phoneNumber: tenant.phoneNumber,
      alternativePhone: tenant.alternativePhone,
      identificationType: tenant.identificationType,
      identificationNumber: tenant.identificationNumber,
      identificationCountry: tenant.identificationCountry,
      dateOfBirth: tenant.dateOfBirth?.toISOString() ?? null,
      occupation: tenant.occupation,
      employer: tenant.employer,
      postalAddress: tenant.postalAddress,
      physicalAddress: tenant.physicalAddress,
      emergencyContactName: tenant.emergencyContactName,
      emergencyContactPhone: tenant.emergencyContactPhone,
      emergencyContactRelationship: tenant.emergencyContactRelationship,
      nextOfKinName: tenant.nextOfKinName,
      nextOfKinPhone: tenant.nextOfKinPhone,
      nextOfKinRelationship: tenant.nextOfKinRelationship,
      notes: tenant.notes,
      status: tenant.status,
      userId: tenant.userId,
      createdBy: tenant.createdBy,
      updatedBy: tenant.updatedBy,
      createdAt: tenant.createdAt.toISOString(),
      updatedAt: tenant.updatedAt.toISOString(),
      user: tenant.user
        ? {
            id: tenant.user.id,
            email: tenant.user.email,
            fullName: tenant.user.fullName,
          }
        : undefined,
      documents: tenant.documents?.map((doc) => ({
        id: doc.id,
        tenantId: doc.tenantId,
        documentType: doc.documentType,
        fileName: doc.fileName,
        contentType: doc.contentType,
        sizeBytes: doc.sizeBytes,
        uploadedBy: doc.uploadedBy,
        createdAt: doc.createdAt.toISOString(),
      })),
    };
  }
}

export const tenantService = new TenantService(prisma);
