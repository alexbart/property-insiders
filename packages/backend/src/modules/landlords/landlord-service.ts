import { Prisma, type PrismaClient } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { auditService } from '@modules/audit/audit.service';
import { NotFoundError, ConflictError } from '@middleware/error-handler';
import { ActorType } from '@modules/audit/audit.types';
import type { LandlordListParams, LandlordResponse, CreateLandlordRequest, UpdateLandlordRequest } from './landlord-schemas';

export interface LandlordWithRelations extends LandlordResponse {}

export interface PaginatedLandlords {
  landlords: LandlordWithRelations[];
  total: number;
  page: number;
  limit: number;
}

export type { LandlordListParams } from './landlord-schemas';

export class LandlordService {
  constructor(private readonly client: PrismaClient) {}

  async listLandlords(params: LandlordListParams): Promise<PaginatedLandlords> {
    const { page = 1, limit = 20, search, type, status } = params;
    const skip = (page - 1) * limit;

    const where: Prisma.LandlordWhereInput = {};

    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { identification: { contains: search, mode: 'insensitive' } },
        { registrationNo: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (type) {
      where.type = type;
    }

    if (status) {
      where.status = status;
    }

    const [landlords, total] = await Promise.all([
      this.client.landlord.findMany({
        where,
        include: {
          user: {
            select: { id: true, email: true, fullName: true },
          },
        },
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.client.landlord.count({ where }),
    ]);

    return {
      landlords: landlords.map((landlord) => ({
        id: landlord.id,
        type: landlord.type,
        name: landlord.name,
        email: landlord.email,
        phone: landlord.phone,
        identification: landlord.identification,
        registrationNo: landlord.registrationNo,
        addressLine1: landlord.addressLine1,
        addressLine2: landlord.addressLine2,
        city: landlord.city,
        county: landlord.county,
        postalCode: landlord.postalCode,
        country: landlord.country,
        notes: landlord.notes,
        status: landlord.status,
        userId: landlord.userId,
        createdBy: landlord.createdBy,
        updatedBy: landlord.updatedBy,
        createdAt: landlord.createdAt.toISOString(),
        updatedAt: landlord.updatedAt.toISOString(),
      })),
      total,
      page,
      limit,
    };
  }

  async getLandlordById(landlordId: string, client: Prisma.TransactionClient = this.client): Promise<LandlordWithRelations> {
    const landlord = await client.landlord.findUnique({
      where: { id: landlordId },
      include: {
        user: {
          select: { id: true, email: true, fullName: true },
        },
      },
    });

    if (!landlord) {
      throw new NotFoundError('Landlord', landlordId);
    }

    return {
      id: landlord.id,
      type: landlord.type,
      name: landlord.name,
      email: landlord.email,
      phone: landlord.phone,
      identification: landlord.identification,
      registrationNo: landlord.registrationNo,
      addressLine1: landlord.addressLine1,
      addressLine2: landlord.addressLine2,
      city: landlord.city,
      county: landlord.county,
      postalCode: landlord.postalCode,
      country: landlord.country,
      notes: landlord.notes,
      status: landlord.status,
      userId: landlord.userId,
      createdBy: landlord.createdBy,
      updatedBy: landlord.updatedBy,
      createdAt: landlord.createdAt.toISOString(),
      updatedAt: landlord.updatedAt.toISOString(),
    };
  }

  async createLandlord(
    data: CreateLandlordRequest,
    requestId: string,
    actorId: string
  ): Promise<LandlordWithRelations> {
    return this.client.$transaction((tx) => this.createLandlordInTransaction(tx, data, requestId, actorId));
  }

  async createLandlordInTransaction(
    tx: Prisma.TransactionClient,
    data: CreateLandlordRequest,
    requestId: string,
    actorId: string
  ): Promise<LandlordWithRelations> {
    const email = data.email?.trim() ? data.email : null;
    const identification = data.identification?.trim() ? data.identification : null;
    if (email) {
      const existing = await tx.landlord.findUnique({
        where: { email },
      });
      if (existing) {
        throw new ConflictError('Landlord with this email already exists');
      }
    }

    if (identification) {
      const existing = await tx.landlord.findUnique({
        where: { identification },
      });
      if (existing) {
        throw new ConflictError('Landlord with this identification already exists');
      }
    }

    const registrationNo = data.registrationNo?.trim() ? data.registrationNo : null;
    if (registrationNo) {
      const existing = await tx.landlord.findUnique({
        where: { registrationNo },
      });
      if (existing) {
        throw new ConflictError('Landlord with this registration number already exists');
      }
    }

    const userId = data.userId?.trim() || null;
    if (userId) {
      const existing = await tx.landlord.findUnique({
        where: { userId },
      });
      if (existing) {
        throw new ConflictError('Landlord with this user account already exists');
      }
    }

    const landlord = await tx.landlord.create({
      data: {
        type: data.type,
        name: data.name,
        email,
        phone: data.phone ?? null,
        identification,
        registrationNo,
        addressLine1: data.addressLine1 ?? null,
        addressLine2: data.addressLine2 ?? null,
        city: data.city ?? null,
        county: data.county ?? null,
        postalCode: data.postalCode ?? null,
        country: data.country ?? 'Kenya',
        notes: data.notes ?? null,
        userId,
        createdBy: actorId,
        updatedBy: actorId,
      },
    }).catch((cause: unknown) => {
      if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === 'P2002') {
        const target = cause.meta?.['target'];
        if (Array.isArray(target)) {
          if (target.includes('email')) {
            throw new ConflictError('Landlord with this email already exists');
          }
          if (target.includes('identification')) {
            throw new ConflictError('Landlord with this identification already exists');
          }
          if (target.includes('registration_no') || target.includes('registrationNo')) {
            throw new ConflictError('Landlord with this registration number already exists');
          }
        }
      }
      throw cause;
    });

    await auditService.logInTransaction(tx, {
      requestId,
      userId: actorId,
      actorType: ActorType.USER,
      action: 'LANDLORD_CREATED',
      entity: 'Landlord',
      entityId: landlord.id,
      newValues: {
        id: landlord.id,
        type: landlord.type,
        name: landlord.name,
        email: landlord.email,
        phone: landlord.phone,
        identification: landlord.identification,
        registrationNo: landlord.registrationNo,
        status: landlord.status,
        userId: landlord.userId,
      },
      metadata: { createdBy: actorId },
    });

    return this.getLandlordById(landlord.id, tx);
  }

  async updateLandlord(
    landlordId: string,
    data: UpdateLandlordRequest,
    requestId: string,
    actorId: string
  ): Promise<LandlordWithRelations> {
    const existing = await this.client.landlord.findUnique({
      where: { id: landlordId },
    });

    if (!existing) {
      throw new NotFoundError('Landlord', landlordId);
    }

    if (data.email !== undefined && data.email !== existing.email) {
      const duplicate = await this.client.landlord.findUnique({
        where: { email: data.email },
      });
      if (duplicate) {
        throw new ConflictError('Landlord with this email already exists');
      }
    }

    if (data.identification !== undefined && data.identification !== existing.identification) {
      const duplicate = await this.client.landlord.findUnique({
        where: { identification: data.identification },
      });
      if (duplicate) {
        throw new ConflictError('Landlord with this identification already exists');
      }
    }

    if (data.registrationNo !== undefined && data.registrationNo !== existing.registrationNo) {
      const duplicate = await this.client.landlord.findUnique({
        where: { registrationNo: data.registrationNo },
      });
      if (duplicate) {
        throw new ConflictError('Landlord with this registration number already exists');
      }
    }

    if (data.userId !== undefined && data.userId !== existing.userId) {
      const duplicate = await this.client.landlord.findUnique({
        where: { userId: data.userId },
      });
      if (duplicate) {
        throw new ConflictError('Landlord with this user account already exists');
      }
    }

    const oldValues = {
      name: existing.name,
      email: existing.email,
      phone: existing.phone,
      identification: existing.identification,
      registrationNo: existing.registrationNo,
      addressLine1: existing.addressLine1,
      addressLine2: existing.addressLine2,
      city: existing.city,
      county: existing.county,
      postalCode: existing.postalCode,
      country: existing.country,
      notes: existing.notes,
      userId: existing.userId,
    };

    return this.client.$transaction(async (tx) => {
      const landlord = await tx.landlord.update({
        where: { id: landlordId },
        data: {
          name: data.name ?? existing.name,
          email: data.email ?? existing.email,
          phone: data.phone ?? existing.phone,
          identification: data.identification ?? existing.identification,
          registrationNo: data.registrationNo ?? existing.registrationNo,
          addressLine1: data.addressLine1 ?? existing.addressLine1,
          addressLine2: data.addressLine2 ?? existing.addressLine2,
          city: data.city ?? existing.city,
          county: data.county ?? existing.county,
          postalCode: data.postalCode ?? existing.postalCode,
          country: data.country ?? existing.country,
          notes: data.notes ?? existing.notes,
          userId: data.userId ?? existing.userId,
          updatedBy: actorId,
        },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: 'LANDLORD_UPDATED',
        entity: 'Landlord',
        entityId: landlordId,
        oldValues,
        newValues: {
          name: landlord.name,
          email: landlord.email,
          phone: landlord.phone,
          identification: landlord.identification,
          registrationNo: landlord.registrationNo,
          addressLine1: landlord.addressLine1,
          addressLine2: landlord.addressLine2,
          city: landlord.city,
          county: landlord.county,
          postalCode: landlord.postalCode,
          country: landlord.country,
          notes: landlord.notes,
          userId: landlord.userId,
        },
        metadata: { updatedBy: actorId },
      });

      return this.getLandlordById(landlord.id, tx);
    });
  }

  async updateLandlordStatus(
    landlordId: string,
    status: 'ACTIVE' | 'INACTIVE',
    requestId: string,
    actorId: string
  ): Promise<LandlordWithRelations> {
    const existing = await this.client.landlord.findUnique({
      where: { id: landlordId },
    });

    if (!existing) {
      throw new NotFoundError('Landlord', landlordId);
    }

    const oldStatus = existing.status;

    return this.client.$transaction(async (tx) => {
      const landlord = await tx.landlord.update({
        where: { id: landlordId },
        data: { status, updatedBy: actorId },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: status === 'ACTIVE' ? 'LANDLORD_ACTIVATED' : 'LANDLORD_DEACTIVATED',
        entity: 'Landlord',
        entityId: landlordId,
        oldValues: { status: oldStatus },
        newValues: { status },
        metadata: { updatedBy: actorId },
      });

      return this.getLandlordById(landlord.id, tx);
    });
  }
}

export const landlordService = new LandlordService(prisma);
