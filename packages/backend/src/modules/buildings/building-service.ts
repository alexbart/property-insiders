import type { PrismaClient, Prisma, Building, Unit, Property } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { auditService } from '@modules/audit/audit.service';
import { NotFoundError, ValidationError } from '@middleware/error-handler';
import { ActorType } from '@modules/audit/audit.types';
import type {
  BuildingListParams,
  BuildingResponse,
  CreateBuildingRequest,
  UpdateBuildingRequest,
  PaginatedBuildings,
} from './building-schemas';

export interface BuildingWithRelations extends BuildingResponse {}

export class BuildingService {
  constructor(private readonly client: PrismaClient) {}

  async listBuildings(propertyId: string, params: BuildingListParams): Promise<PaginatedBuildings> {
    const { page = 1, limit = 20, search, status } = params;
    const skip = (page - 1) * limit;

    const where: Prisma.BuildingWhereInput = { propertyId };

    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { reference: { contains: search, mode: 'insensitive' } },
        { address: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (status) where.status = status;

    const [buildings, total] = await Promise.all([
      this.client.building.findMany({
        where,
        include: {
          units: {
            select: { id: true, status: true },
          },
          property: {
            select: { id: true, name: true, reference: true },
          },
        },
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.client.building.count({ where }),
    ]);

    return {
      buildings: buildings.map((b) => this.mapBuilding(b)),
      total,
      page,
      limit,
    };
  }

  async getBuildingById(buildingId: string, client: Prisma.TransactionClient = this.client): Promise<BuildingWithRelations> {
    const building = await client.building.findUnique({
      where: { id: buildingId },
      include: {
        units: {
          select: { id: true, status: true },
        },
        property: {
          select: { id: true, name: true, reference: true },
        },
      },
    });

    if (!building) {
      throw new NotFoundError('Building', buildingId);
    }

    return this.mapBuilding(building);
  }

  async createBuilding(
    propertyId: string,
    data: CreateBuildingRequest,
    requestId: string,
    actorId: string
  ): Promise<BuildingWithRelations> {
    const property = await this.client.property.findUnique({
      where: { id: propertyId },
    });

    if (!property) {
      throw new NotFoundError('Property', propertyId);
    }

    if (data.reference) {
      const existing = await this.client.building.findFirst({
        where: { propertyId, reference: data.reference },
      });

      if (existing) {
        throw new ValidationError('A building with this reference already exists for this property');
      }
    }

    return this.client.$transaction(async (tx) => {
      const building = await tx.building.create({
        data: {
          propertyId,
          name: data.name,
          reference: data.reference ?? null,
          description: data.description ?? null,
          floors: data.floors ?? null,
          address: data.address ?? null,
          latitude: data.latitude ?? null,
          longitude: data.longitude ?? null,
          notes: data.notes ?? null,
          createdBy: actorId,
          updatedBy: actorId,
        },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: 'BUILDING_CREATED',
        entity: 'Building',
        entityId: building.id,
        newValues: {
          id: building.id,
          propertyId: building.propertyId,
          name: building.name,
          reference: building.reference,
          status: building.status,
          latitude: building.latitude?.toString(),
          longitude: building.longitude?.toString(),
        },
        metadata: { createdBy: actorId },
      });

      return this.getBuildingById(building.id, tx);
    });
  }

  async updateBuilding(
    buildingId: string,
    data: UpdateBuildingRequest,
    requestId: string,
    actorId: string
  ): Promise<BuildingWithRelations> {
    const existing = await this.client.building.findUnique({
      where: { id: buildingId },
    });

    if (!existing) {
      throw new NotFoundError('Building', buildingId);
    }

    if (data.reference !== undefined && data.reference !== existing.reference) {
      const duplicate = await this.client.building.findFirst({
        where: {
          propertyId: existing.propertyId,
          reference: data.reference,
          id: { not: buildingId },
        },
      });

      if (duplicate) {
        throw new ValidationError('A building with this reference already exists for this property');
      }
    }

    const oldValues = {
      name: existing.name,
      reference: existing.reference,
      description: existing.description,
      floors: existing.floors,
      address: existing.address,
      latitude: existing.latitude?.toString(),
      longitude: existing.longitude?.toString(),
      notes: existing.notes,
    };

    return this.client.$transaction(async (tx) => {
      const building = await tx.building.update({
        where: { id: buildingId },
        data: {
          name: data.name ?? existing.name,
          reference: data.reference !== undefined ? data.reference : existing.reference,
          description: data.description ?? existing.description,
          floors: data.floors !== undefined ? data.floors : existing.floors,
          address: data.address ?? existing.address,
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
        action: 'BUILDING_UPDATED',
        entity: 'Building',
        entityId: buildingId,
        oldValues,
        newValues: {
          name: building.name,
          reference: building.reference,
          description: building.description,
          floors: building.floors,
          address: building.address,
          latitude: building.latitude?.toString(),
          longitude: building.longitude?.toString(),
          notes: building.notes,
        },
        metadata: { updatedBy: actorId },
      });

      return this.getBuildingById(building.id, tx);
    });
  }

  async updateBuildingStatus(
    buildingId: string,
    status: 'ACTIVE' | 'INACTIVE' | 'UNDER_MAINTENANCE' | 'ARCHIVED',
    requestId: string,
    actorId: string
  ): Promise<BuildingWithRelations> {
    const existing = await this.client.building.findUnique({
      where: { id: buildingId },
      include: {
        units: {
          where: { status: { notIn: ['INACTIVE', 'ARCHIVED'] } },
          select: { id: true, status: true },
        },
      },
    });

    if (!existing) {
      throw new NotFoundError('Building', buildingId);
    }

    if (status === 'ARCHIVED' && existing.units.length > 0) {
      throw new ValidationError('Cannot archive building with active units. Please handle all units first.');
    }

    const oldStatus = existing.status;

    return this.client.$transaction(async (tx) => {
      const building = await tx.building.update({
        where: { id: buildingId },
        data: { status, updatedBy: actorId },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: `BUILDING_STATUS_${status}`,
        entity: 'Building',
        entityId: buildingId,
        oldValues: { status: oldStatus },
        newValues: { status },
        metadata: { updatedBy: actorId },
      });

      return this.getBuildingById(building.id, tx);
    });
  }

  private mapBuilding(building: Building & {
    units?: Array<Pick<Unit, 'status'>>;
    property?: Pick<Property, 'id' | 'name' | 'reference'>;
  }): BuildingWithRelations {
    const activeUnits = building.units?.filter((u) => u.status !== 'ARCHIVED' && u.status !== 'INACTIVE') ?? [];
    const totalUnits = building.units?.length ?? 0;

    return {
      id: building.id,
      propertyId: building.propertyId,
      name: building.name,
      reference: building.reference,
      description: building.description,
      floors: building.floors,
      address: building.address,
      latitude: building.latitude ? String(building.latitude) : null,
      longitude: building.longitude ? String(building.longitude) : null,
      status: building.status,
      notes: building.notes,
      createdBy: building.createdBy,
      updatedBy: building.updatedBy,
      createdAt: building.createdAt.toISOString(),
      updatedAt: building.updatedAt.toISOString(),
      property: building.property ? {
        id: building.property.id,
        name: building.property.name,
        reference: building.property.reference,
      } : undefined,
      unitCount: totalUnits,
      activeUnitCount: activeUnits.length,
    };
  }
}

export const buildingService = new BuildingService(prisma);
