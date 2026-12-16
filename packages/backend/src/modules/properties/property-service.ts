import type { PrismaClient, Prisma, Property, PropertyMedia, OwnershipShare, Landlord } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { auditService } from '@modules/audit/audit.service';
import { NotFoundError, ValidationError } from '@middleware/error-handler';
import { ActorType } from '@modules/audit/audit.types';
import type {
  PropertyListParams,
  PropertyResponse,
  CreatePropertyRequest,
  UpdatePropertyRequest,
  CreateOwnershipShareRequest,
  UpdateOwnershipShareRequest,
  EndOwnershipShareRequest,
  OwnershipShareListParams,
  OwnershipShareResponse,
  PaginatedProperties,
  PaginatedOwnershipShares,
} from './property-schemas';

interface OwnershipShareInput {
  landlordId: string;
  percentage: number;
  startDate: string;
  endDate?: string | null;
  notes?: string | null;
}

export interface PropertyWithRelations extends PropertyResponse {}

type OwnershipShareWithLandlord = OwnershipShare & {
  landlord?: Pick<Landlord, 'id' | 'name' | 'type'> & Partial<Pick<Landlord, 'email' | 'phone'>>;
};

export class PropertyService {
  constructor(private readonly client: PrismaClient) {}

  async listProperties(params: PropertyListParams): Promise<PaginatedProperties> {
    const { page = 1, limit = 20, search, classification, type, status, county, subCounty, city } = params;
    const skip = (page - 1) * limit;

    const where: Prisma.PropertyWhereInput = {};

    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { reference: { contains: search, mode: 'insensitive' } },
        { city: { contains: search, mode: 'insensitive' } },
        { county: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (classification) where.classification = classification;
    if (type) where.type = type;
    if (status) where.status = status;
    if (county) where.county = { equals: county, mode: 'insensitive' };
    if (subCounty) where.subCounty = { equals: subCounty, mode: 'insensitive' };
    if (city) where.city = { equals: city, mode: 'insensitive' };

    const [properties, total] = await Promise.all([
      this.client.property.findMany({
        where,
        include: {
          media: { orderBy: { sortOrder: 'asc' } },
          ownershipShares: {
            where: { endDate: null },
            include: { landlord: { select: { id: true, name: true, type: true } } },
          },
          createdByUser: { select: { id: true, email: true, fullName: true } },
          updatedByUser: { select: { id: true, email: true, fullName: true } },
        },
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.client.property.count({ where }),
    ]);

    return {
      properties: properties.map((p) => this.mapProperty(p)),
      total,
      page,
      limit,
    };
  }

  async getPropertyById(
    propertyId: string,
    { client = this.client, ownerUserId }: {
      client?: Prisma.TransactionClient;
      ownerUserId?: string;
    } = {},
  ): Promise<PropertyWithRelations> {
    const now = new Date();
    const property = await client.property.findUnique({
      where: {
        id: propertyId,
        ...(ownerUserId && {
          ownershipShares: {
            some: {
              landlord: { userId: ownerUserId, status: 'ACTIVE' },
              startDate: { lte: now },
              OR: [{ endDate: null }, { endDate: { gte: now } }],
            },
          },
        }),
      },
      include: {
        media: { orderBy: { sortOrder: 'asc' } },
        ownershipShares: {
          include: { landlord: { select: { id: true, name: true, type: true, email: true, phone: true } } },
        },
        createdByUser: { select: { id: true, email: true, fullName: true } },
        updatedByUser: { select: { id: true, email: true, fullName: true } },
      },
    });

    if (!property) {
      throw new NotFoundError('Property', propertyId);
    }

    return this.mapProperty(property);
  }

  async createProperty(
    data: CreatePropertyRequest,
    requestId: string,
    actorId: string
  ): Promise<PropertyWithRelations> {
    return this.client.$transaction((tx) => this.createPropertyInTransaction(tx, data, requestId, actorId));
  }

  async createPropertyInTransaction(
    tx: Prisma.TransactionClient,
    data: CreatePropertyRequest,
    requestId: string,
    actorId: string
  ): Promise<PropertyWithRelations> {
    const reference = await this.generatePropertyReference(tx);

    const ownershipShares: OwnershipShareInput[] = (data.ownershipShares ?? []).map(s => ({
      landlordId: s.landlordId,
      percentage: s.percentage,
      startDate: s.startDate,
      endDate: s.endDate ?? null,
      notes: s.notes ?? null,
    }));

    const property = await tx.property.create({
      data: {
        reference,
        name: data.name,
        description: data.description ?? null,
        classification: data.classification,
        type: data.type,
        addressLine1: data.addressLine1 ?? null,
        addressLine2: data.addressLine2 ?? null,
        city: data.city ?? null,
        county: data.county ?? null,
        subCounty: data.subCounty ?? null,
        postalCode: data.postalCode ?? null,
        country: data.country ?? 'Kenya',
        postalAddressLine1: data.postalAddressLine1 ?? null,
        postalAddressLine2: data.postalAddressLine2 ?? null,
        postalCity: data.postalCity ?? null,
        postalCounty: data.postalCounty ?? null,
        postalPostalCode: data.postalPostalCode ?? null,
        postalCountry: data.postalCountry ?? 'Kenya',
        latitude: data.latitude ?? null,
        longitude: data.longitude ?? null,
        notes: data.notes ?? null,
        createdBy: actorId,
        updatedBy: actorId,
      },
    });

    if (ownershipShares.length > 0) {
      await this.validateOwnershipPercentages(tx, property.id, ownershipShares);
      await this.validateNoOverlappingOwnership(tx, property.id, ownershipShares);

      for (const share of ownershipShares) {
        await tx.ownershipShare.create({
          data: {
            propertyId: property.id,
            landlordId: share.landlordId,
            percentage: share.percentage,
            startDate: new Date(share.startDate),
            endDate: share.endDate ? new Date(share.endDate) : null,
            notes: share.notes ?? null,
            createdBy: actorId,
          },
        });
      }
    }

    await auditService.logInTransaction(tx, {
      requestId,
      userId: actorId,
      actorType: ActorType.USER,
      action: 'PROPERTY_CREATED',
      entity: 'Property',
      entityId: property.id,
      newValues: {
        id: property.id,
        reference: property.reference,
        name: property.name,
        classification: property.classification,
        type: property.type,
        status: property.status,
        latitude: property.latitude?.toString(),
        longitude: property.longitude?.toString(),
      },
      metadata: { createdBy: actorId },
    });

    return this.getPropertyById(property.id, { client: tx });
  }

  async updateProperty(
    propertyId: string,
    data: UpdatePropertyRequest,
    requestId: string,
    actorId: string
  ): Promise<PropertyWithRelations> {
    const existing = await this.client.property.findUnique({
      where: { id: propertyId },
    });

    if (!existing) {
      throw new NotFoundError('Property', propertyId);
    }

    const oldValues = {
      name: existing.name,
      description: existing.description,
      classification: existing.classification,
      type: existing.type,
      addressLine1: existing.addressLine1,
      addressLine2: existing.addressLine2,
      city: existing.city,
      county: existing.county,
      subCounty: existing.subCounty,
      postalCode: existing.postalCode,
      country: existing.country,
      postalAddressLine1: existing.postalAddressLine1,
      postalAddressLine2: existing.postalAddressLine2,
      postalCity: existing.postalCity,
      postalCounty: existing.postalCounty,
      postalPostalCode: existing.postalPostalCode,
      postalCountry: existing.postalCountry,
      latitude: existing.latitude?.toString(),
      longitude: existing.longitude?.toString(),
      notes: existing.notes,
    };

    return this.client.$transaction(async (tx) => {
      const property = await tx.property.update({
        where: { id: propertyId },
        data: {
          name: data.name ?? existing.name,
          description: data.description ?? existing.description,
          classification: data.classification ?? existing.classification,
          type: data.type ?? existing.type,
          addressLine1: data.addressLine1 ?? existing.addressLine1,
          addressLine2: data.addressLine2 ?? existing.addressLine2,
          city: data.city ?? existing.city,
          county: data.county ?? existing.county,
          subCounty: data.subCounty ?? existing.subCounty,
          postalCode: data.postalCode ?? existing.postalCode,
          country: data.country ?? existing.country,
          postalAddressLine1: data.postalAddressLine1 ?? existing.postalAddressLine1,
          postalAddressLine2: data.postalAddressLine2 ?? existing.postalAddressLine2,
          postalCity: data.postalCity ?? existing.postalCity,
          postalCounty: data.postalCounty ?? existing.postalCounty,
          postalPostalCode: data.postalPostalCode ?? existing.postalPostalCode,
          postalCountry: data.postalCountry ?? existing.postalCountry,
          latitude: data.latitude ?? existing.latitude,
          longitude: data.longitude ?? existing.longitude,
          notes: data.notes ?? existing.notes,
          updatedBy: actorId,
        },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: 'PROPERTY_UPDATED',
        entity: 'Property',
        entityId: propertyId,
        oldValues,
        newValues: {
          name: property.name,
          description: property.description,
          classification: property.classification,
          type: property.type,
          addressLine1: property.addressLine1,
          addressLine2: property.addressLine2,
          city: property.city,
          county: property.county,
          subCounty: property.subCounty,
          postalCode: property.postalCode,
          country: property.country,
          postalAddressLine1: property.postalAddressLine1,
          postalAddressLine2: property.postalAddressLine2,
          postalCity: property.postalCity,
          postalCounty: property.postalCounty,
          postalPostalCode: property.postalPostalCode,
          postalCountry: property.postalCountry,
          latitude: property.latitude?.toString(),
          longitude: property.longitude?.toString(),
          notes: property.notes,
        },
        metadata: { updatedBy: actorId },
      });

      return this.getPropertyById(property.id, { client: tx });
    });
  }

  async updatePropertyStatus(
    propertyId: string,
    status: 'ACTIVE' | 'INACTIVE' | 'UNDER_MAINTENANCE' | 'PENDING_VERIFICATION' | 'ARCHIVED',
    requestId: string,
    actorId: string
  ): Promise<PropertyWithRelations> {
    const existing = await this.client.property.findUnique({
      where: { id: propertyId },
    });

    if (!existing) {
      throw new NotFoundError('Property', propertyId);
    }

    const oldStatus = existing.status;

    return this.client.$transaction(async (tx) => {
      const property = await tx.property.update({
        where: { id: propertyId },
        data: { status, updatedBy: actorId },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: `PROPERTY_STATUS_${status}`,
        entity: 'Property',
        entityId: propertyId,
        oldValues: { status: oldStatus },
        newValues: { status },
        metadata: { updatedBy: actorId },
      });

      return this.getPropertyById(property.id, { client: tx });
    });
  }

  async listOwnershipShares(propertyId: string, params: OwnershipShareListParams): Promise<PaginatedOwnershipShares> {
    const { page = 1, limit = 20, landlordId, activeOnly = false } = params;
    const skip = (page - 1) * limit;

    const where: Prisma.OwnershipShareWhereInput = { propertyId };
    if (landlordId) where.landlordId = landlordId;
    if (activeOnly) where.endDate = null;

    const [shares, total] = await Promise.all([
      this.client.ownershipShare.findMany({
        where,
        include: { landlord: { select: { id: true, name: true, type: true, email: true, phone: true } } },
        skip,
        take: limit,
        orderBy: { startDate: 'desc' },
      }),
      this.client.ownershipShare.count({ where }),
    ]);

    return {
      ownershipShares: shares.map((s) => this.mapOwnershipShare(s)),
      total,
      page,
      limit,
    };
  }

  async addOwnershipShare(
    propertyId: string,
    data: CreateOwnershipShareRequest,
    requestId: string,
    actorId: string
  ): Promise<OwnershipShareResponse> {
    const property = await this.client.property.findUnique({
      where: { id: propertyId },
    });

    if (!property) {
      throw new NotFoundError('Property', propertyId);
    }

    const landlord = await this.client.landlord.findUnique({
      where: { id: data.landlordId },
    });

    if (!landlord) {
      throw new NotFoundError('Landlord', data.landlordId);
    }

    const startDate = new Date(data.startDate);
    const endDate = data.endDate ? new Date(data.endDate) : null;
    if (Number.isNaN(startDate.getTime()) || (endDate && Number.isNaN(endDate.getTime()))) {
      throw new ValidationError('Provide valid ownership dates.');
    }
    if (endDate && endDate < startDate) {
      throw new ValidationError('End date must be on or after the start date.');
    }

    const shareInput: OwnershipShareInput = {
      landlordId: data.landlordId,
      percentage: data.percentage,
      startDate: data.startDate,
      endDate: data.endDate ?? null,
      notes: data.notes ?? null,
    };

    await this.validateOwnershipPercentages(this.client, propertyId, [shareInput]);
    await this.validateNoOverlappingOwnership(this.client, propertyId, [shareInput]);

    return this.client.$transaction(async (tx) => {
      const share = await tx.ownershipShare.create({
        data: {
          propertyId,
          landlordId: data.landlordId,
          percentage: data.percentage,
          startDate,
          endDate,
          notes: data.notes ?? null,
          createdBy: actorId,
        },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: 'OWNERSHIP_CREATED',
        entity: 'OwnershipShare',
        entityId: share.id,
        newValues: {
          id: share.id,
          propertyId: share.propertyId,
          landlordId: share.landlordId,
          percentage: share.percentage.toString(),
          startDate: share.startDate.toISOString(),
          endDate: share.endDate?.toISOString() ?? null,
        },
        metadata: { createdBy: actorId },
      });

      return this.mapOwnershipShare(share);
    });
  }

  async updateOwnershipShare(
    ownershipId: string,
    data: UpdateOwnershipShareRequest,
    requestId: string,
    actorId: string
  ): Promise<OwnershipShareResponse> {
    const existing = await this.client.ownershipShare.findUnique({
      where: { id: ownershipId },
    });

    if (!existing) {
      throw new NotFoundError('OwnershipShare', ownershipId);
    }

    const newPercentage = data.percentage ?? existing.percentage;
    const newStartDate = data.startDate ? new Date(data.startDate) : existing.startDate;
    const newEndDate = data.endDate !== undefined ? (data.endDate ? new Date(data.endDate) : null) : existing.endDate;

    const shareInput: OwnershipShareInput = {
      landlordId: existing.landlordId,
      percentage: Number(newPercentage),
      startDate: newStartDate.toISOString(),
      endDate: newEndDate?.toISOString() ?? null,
      notes: data.notes ?? existing.notes ?? null,
    };

    await this.validateOwnershipPercentages(this.client, existing.propertyId, [shareInput], ownershipId);
    await this.validateNoOverlappingOwnership(this.client, existing.propertyId, [shareInput], ownershipId);

    const oldValues = {
      percentage: existing.percentage.toString(),
      startDate: existing.startDate.toISOString(),
      endDate: existing.endDate?.toISOString() ?? null,
      notes: existing.notes,
    };

    return this.client.$transaction(async (tx) => {
      const share = await tx.ownershipShare.update({
        where: { id: ownershipId },
        data: {
          percentage: newPercentage,
          startDate: newStartDate,
          endDate: newEndDate,
          notes: data.notes ?? existing.notes,
        },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: 'OWNERSHIP_UPDATED',
        entity: 'OwnershipShare',
        entityId: ownershipId,
        oldValues,
        newValues: {
          percentage: share.percentage.toString(),
          startDate: share.startDate.toISOString(),
          endDate: share.endDate?.toISOString() ?? null,
          notes: share.notes,
        },
        metadata: { updatedBy: actorId },
      });

      return this.mapOwnershipShare(share);
    });
  }

  async endOwnershipShare(
    ownershipId: string,
    data: EndOwnershipShareRequest,
    requestId: string,
    actorId: string
  ): Promise<OwnershipShareResponse> {
    const existing = await this.client.ownershipShare.findUnique({
      where: { id: ownershipId },
    });

    if (!existing) {
      throw new NotFoundError('OwnershipShare', ownershipId);
    }

    const existingEndDate = existing.endDate;

    if (existingEndDate) {
      throw new ValidationError('Ownership share already ended');
    }

    const endDate = new Date(data.endDate);

    if (endDate < existing.startDate) {
      throw new ValidationError('End date cannot be before start date');
    }

    const oldValues = {
      endDate: null,
    };

    return this.client.$transaction(async (tx) => {
      const share = await tx.ownershipShare.update({
        where: { id: ownershipId },
        data: { endDate },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: 'OWNERSHIP_ENDED',
        entity: 'OwnershipShare',
        entityId: ownershipId,
        oldValues,
        newValues: { endDate: share.endDate?.toISOString() ?? null },
        metadata: { updatedBy: actorId },
      });

      return this.mapOwnershipShare(share);
    });
  }

  private async generatePropertyReference(tx: Prisma.TransactionClient): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `PROP-${year}-`;

    const lastProperty = await tx.property.findFirst({
      where: { reference: { startsWith: prefix } },
      orderBy: { reference: 'desc' },
      select: { reference: true },
    });

    let sequence = 1;
    if (lastProperty) {
      const parts = lastProperty.reference.split('-');
      const lastSequence = parts[2] ? parseInt(parts[2], 10) : NaN;
      if (!isNaN(lastSequence)) {
        sequence = lastSequence + 1;
      }
    }

    return `${prefix}${sequence.toString().padStart(4, '0')}`;
  }

  private async validateOwnershipPercentages(
    client: PrismaClient | Prisma.TransactionClient,
    propertyId: string,
    newShares: OwnershipShareInput[],
    excludeOwnershipId?: string
  ): Promise<void> {
    const where: Prisma.OwnershipShareWhereInput = {
      propertyId,
      endDate: null,
    };
    if (excludeOwnershipId) {
      where.id = { not: excludeOwnershipId };
    }

    const activeShares = await client.ownershipShare.findMany({ where });

    let totalPercentage = activeShares.reduce((sum, s) => sum + Number(s.percentage), 0);

    for (const share of newShares) {
      const existingForLandlord = activeShares.find(s => s.landlordId === share.landlordId);
      if (existingForLandlord && !excludeOwnershipId) {
        totalPercentage -= Number(existingForLandlord.percentage);
      }
      totalPercentage += share.percentage;
    }

    if (totalPercentage > 100) {
      throw new ValidationError('Total active ownership percentage cannot exceed 100%');
    }
  }

  private async validateNoOverlappingOwnership(
    client: PrismaClient | Prisma.TransactionClient,
    propertyId: string,
    newShares: OwnershipShareInput[],
    excludeOwnershipId?: string
  ): Promise<void> {
    for (const share of newShares) {
      const newStart = new Date(share.startDate);
      const newEnd = share.endDate ? new Date(share.endDate) : null;

      const where: Prisma.OwnershipShareWhereInput = {
        propertyId,
        landlordId: share.landlordId,
      };
      if (excludeOwnershipId) {
        where.id = { not: excludeOwnershipId };
      }
      where.OR = [
        { endDate: null, startDate: { lte: newEnd ?? new Date('9999-12-31') } },
        { endDate: { gte: newStart }, startDate: { lte: newEnd ?? new Date('9999-12-31') } },
      ];

      const overlapping = await client.ownershipShare.findFirst({ where });

      if (overlapping) {
        throw new ValidationError(
          `Landlord already has an overlapping ownership period for this property`
        );
      }
    }
  }

  private mapProperty(property: Property & { media?: PropertyMedia[]; ownershipShares?: OwnershipShareWithLandlord[] }): PropertyWithRelations {
    return {
      id: property.id,
      reference: property.reference,
      name: property.name,
      description: property.description,
      classification: property.classification,
      type: property.type,
      addressLine1: property.addressLine1,
      addressLine2: property.addressLine2,
      city: property.city,
      county: property.county,
      subCounty: property.subCounty,
      postalCode: property.postalCode,
      country: property.country,
      postalAddressLine1: property.postalAddressLine1,
      postalAddressLine2: property.postalAddressLine2,
      postalCity: property.postalCity,
      postalCounty: property.postalCounty,
      postalPostalCode: property.postalPostalCode,
      postalCountry: property.postalCountry,
      latitude: property.latitude ? String(property.latitude) : null,
      longitude: property.longitude ? String(property.longitude) : null,
      status: property.status,
      notes: property.notes,
      createdBy: property.createdBy,
      updatedBy: property.updatedBy,
      createdAt: property.createdAt.toISOString(),
      updatedAt: property.updatedAt.toISOString(),
      media: property.media?.map((m) => ({
        id: m.id,
        propertyId: m.propertyId,
        storageKey: m.storageKey,
        fileName: m.fileName,
        contentType: m.contentType,
        sizeBytes: m.sizeBytes,
        isPrimary: m.isPrimary,
        sortOrder: m.sortOrder,
        createdAt: m.createdAt.toISOString(),
      })) ?? [],
      ownershipShares: property.ownershipShares?.map((s) => ({
        id: s.id,
        propertyId: s.propertyId,
        landlordId: s.landlordId,
        percentage: s.percentage.toString(),
        startDate: s.startDate.toISOString(),
        endDate: s.endDate?.toISOString() ?? null,
        notes: s.notes,
        createdBy: s.createdBy,
        createdAt: s.createdAt.toISOString(),
        landlord: s.landlord ? {
          id: s.landlord.id,
          name: s.landlord.name,
          type: s.landlord.type,
        } : undefined,
      })) ?? [],
    };
  }

  private mapOwnershipShare(share: OwnershipShareWithLandlord): OwnershipShareResponse {
    return {
      id: share.id,
      propertyId: share.propertyId,
      landlordId: share.landlordId,
      percentage: share.percentage.toString(),
      startDate: share.startDate.toISOString(),
      endDate: share.endDate?.toISOString() ?? null,
      notes: share.notes,
      createdBy: share.createdBy,
      createdAt: share.createdAt.toISOString(),
      landlord: share.landlord ? {
        id: share.landlord.id,
        name: share.landlord.name,
        type: share.landlord.type,
        email: share.landlord.email ?? null,
        phone: share.landlord.phone ?? null,
      } : undefined,
    };
  }
}

export const propertyService = new PropertyService(prisma);
