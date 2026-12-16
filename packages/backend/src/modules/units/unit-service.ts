import type { PrismaClient, Prisma, Unit, Building, Property } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { auditService } from '@modules/audit/audit.service';
import { ConflictError, NotFoundError, ValidationError } from '@middleware/error-handler';
import { ActorType } from '@modules/audit/audit.types';
import { PowerMeterNumberSchema } from './unit-schemas';
import type {
  UnitListParams,
  UnitResponse,
  CreateUnitRequest,
  UpdateUnitRequest,
  PaginatedUnits,
  UnitStatus,
} from './unit-schemas';

export interface UnitWithRelations extends UnitResponse {}

export class UnitService {
  constructor(private readonly client: PrismaClient) {}

  async listUnits(propertyId: string, params: UnitListParams): Promise<PaginatedUnits> {
    const { page = 1, limit = 20, search, buildingId, unitType, status } = params;
    const skip = (page - 1) * limit;

    const where: Prisma.UnitWhereInput = { propertyId };

    if (search) {
      where.OR = [
        { reference: { contains: search, mode: 'insensitive' } },
        { name: { contains: search, mode: 'insensitive' } },
        { roomNumber: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (buildingId) where.buildingId = buildingId;
    if (unitType) where.unitType = unitType;
    if (status) where.status = status;

    const [units, total] = await Promise.all([
      this.client.unit.findMany({
        where,
        include: {
          building: {
            select: { id: true, name: true, reference: true },
          },
          property: {
            select: { id: true, name: true, reference: true },
          },
        },
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.client.unit.count({ where }),
    ]);

    return {
      units: units.map((u) => this.mapUnit(u)),
      total,
      page,
      limit,
    };
  }

  async listUnitsByBuilding(buildingId: string, params: UnitListParams): Promise<PaginatedUnits> {
    const building = await this.client.building.findUnique({
      where: { id: buildingId },
    });

    if (!building) {
      throw new NotFoundError('Building', buildingId);
    }

    return this.listUnits(building.propertyId, { ...params, buildingId });
  }

  async getUnitById(unitId: string, client: Prisma.TransactionClient = this.client): Promise<UnitWithRelations> {
    const unit = await client.unit.findUnique({
      where: { id: unitId },
      include: {
        building: {
          select: { id: true, name: true, reference: true },
        },
        property: {
          select: { id: true, name: true, reference: true },
        },
      },
    });

    if (!unit) {
      throw new NotFoundError('Unit', unitId);
    }

    return this.mapUnit(unit);
  }

  async createUnit(
    propertyId: string,
    data: CreateUnitRequest,
    requestId: string,
    actorId: string
  ): Promise<UnitWithRelations> {
    return this.client.$transaction((tx) => this.createUnitInTransaction(tx, propertyId, data, requestId, actorId));
  }

  async createUnitInTransaction(
    tx: Prisma.TransactionClient,
    propertyId: string,
    data: CreateUnitRequest,
    requestId: string,
    actorId: string
  ): Promise<UnitWithRelations> {
    const powerMeterNumber = PowerMeterNumberSchema.parse(data.powerMeterNumber);
    const property = await tx.property.findUnique({
      where: { id: propertyId },
    });

    if (!property) {
      throw new NotFoundError('Property', propertyId);
    }

    const existingRef = await tx.unit.findFirst({
      where: { propertyId, reference: data.reference },
    });

    if (existingRef) {
      throw new ValidationError('A unit with this reference already exists for this property');
    }

    if (data.buildingId) {
      const building = await tx.building.findUnique({
        where: { id: data.buildingId },
      });

      if (!building) {
        throw new NotFoundError('Building', data.buildingId);
      }

      if (building.propertyId !== propertyId) {
        throw new ValidationError('Building does not belong to the specified property');
      }
    }

    const unit = await tx.unit.create({
      data: {
        propertyId,
        buildingId: data.buildingId ?? null,
        reference: data.reference,
        name: data.name ?? null,
        unitType: data.unitType,
        floor: data.floor ?? null,
        roomNumber: data.roomNumber ?? null,
        powerMeterNumber: powerMeterNumber ?? null,
        bedrooms: data.bedrooms ?? null,
        bathrooms: data.bathrooms ?? null,
        selfContained: data.selfContained ?? false,
        hasGarden: data.hasGarden ?? false,
        hasParking: data.hasParking,
        hasOwnCompound: data.hasOwnCompound,
        genderNeutral: data.genderNeutral ?? true,
        studentsAllowed: data.studentsAllowed ?? false,
        description: data.description ?? null,
        monthlyRent: data.monthlyRent,
        depositAmount: data.depositAmount ?? null,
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
      action: 'UNIT_CREATED',
      entity: 'Unit',
      entityId: unit.id,
      newValues: {
        id: unit.id,
        propertyId: unit.propertyId,
        buildingId: unit.buildingId,
        reference: unit.reference,
        unitType: unit.unitType,
        powerMeterNumber: unit.powerMeterNumber,
        monthlyRent: unit.monthlyRent.toString(),
        depositAmount: unit.depositAmount?.toString() ?? null,
        status: unit.status,
        latitude: unit.latitude?.toString(),
        longitude: unit.longitude?.toString(),
      },
      metadata: { createdBy: actorId },
    });

    return this.getUnitById(unit.id, tx);
  }

  async updateUnit(
    unitId: string,
    data: UpdateUnitRequest,
    requestId: string,
    actorId: string
  ): Promise<UnitWithRelations> {
    const powerMeterNumber = PowerMeterNumberSchema.parse(data.powerMeterNumber);
    return this.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM units WHERE id = ${unitId} FOR UPDATE`;
      const existing = await tx.unit.findUnique({
        where: { id: unitId },
      });

      if (!existing) {
        throw new NotFoundError('Unit', unitId);
      }

      if (data.buildingId !== undefined && data.buildingId !== existing.buildingId) {
        if (data.buildingId) {
          const building = await tx.building.findUnique({
            where: { id: data.buildingId },
          });

          if (!building) {
            throw new NotFoundError('Building', data.buildingId);
          }

          if (building.propertyId !== existing.propertyId) {
            throw new ValidationError('Building does not belong to the same property as the unit');
          }
        }
      }

      const oldValues = {
        name: existing.name,
        unitType: existing.unitType,
        buildingId: existing.buildingId,
        floor: existing.floor,
        roomNumber: existing.roomNumber,
        powerMeterNumber: existing.powerMeterNumber,
        bedrooms: existing.bedrooms,
        bathrooms: existing.bathrooms,
        selfContained: existing.selfContained,
        hasGarden: existing.hasGarden,
        hasParking: existing.hasParking,
        hasOwnCompound: existing.hasOwnCompound,
        genderNeutral: existing.genderNeutral,
        studentsAllowed: existing.studentsAllowed,
        description: existing.description,
        monthlyRent: existing.monthlyRent.toString(),
        depositAmount: existing.depositAmount?.toString() ?? null,
        latitude: existing.latitude?.toString(),
        longitude: existing.longitude?.toString(),
        notes: existing.notes,
      };
      const unit = await tx.unit.update({
        where: { id: unitId },
        data: {
          name: data.name ?? existing.name,
          unitType: data.unitType ?? existing.unitType,
          buildingId: data.buildingId !== undefined ? data.buildingId : existing.buildingId,
          floor: data.floor !== undefined ? data.floor : existing.floor,
          roomNumber: data.roomNumber ?? existing.roomNumber,
          ...(powerMeterNumber === undefined ? {} : { powerMeterNumber }),
          bedrooms: data.bedrooms !== undefined ? data.bedrooms : existing.bedrooms,
          bathrooms: data.bathrooms !== undefined ? data.bathrooms : existing.bathrooms,
          selfContained: data.selfContained ?? existing.selfContained,
          hasGarden: data.hasGarden ?? existing.hasGarden,
          hasParking: data.hasParking ?? existing.hasParking,
          hasOwnCompound: data.hasOwnCompound ?? existing.hasOwnCompound,
          genderNeutral: data.genderNeutral ?? existing.genderNeutral,
          studentsAllowed: data.studentsAllowed ?? existing.studentsAllowed,
          description: data.description ?? existing.description,
          monthlyRent: data.monthlyRent ?? existing.monthlyRent,
          depositAmount: data.depositAmount !== undefined ? data.depositAmount : existing.depositAmount,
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
        action: 'UNIT_UPDATED',
        entity: 'Unit',
        entityId: unitId,
        oldValues,
        newValues: {
          name: unit.name,
          unitType: unit.unitType,
          buildingId: unit.buildingId,
          floor: unit.floor,
          roomNumber: unit.roomNumber,
          powerMeterNumber: unit.powerMeterNumber,
          bedrooms: unit.bedrooms,
          bathrooms: unit.bathrooms,
          selfContained: unit.selfContained,
          hasGarden: unit.hasGarden,
          hasParking: unit.hasParking,
          hasOwnCompound: unit.hasOwnCompound,
          genderNeutral: unit.genderNeutral,
          studentsAllowed: unit.studentsAllowed,
          description: unit.description,
          monthlyRent: unit.monthlyRent.toString(),
          depositAmount: unit.depositAmount?.toString() ?? null,
          latitude: unit.latitude?.toString(),
          longitude: unit.longitude?.toString(),
          notes: unit.notes,
        },
        metadata: { updatedBy: actorId },
      });

      return this.getUnitById(unit.id, tx);
    });
  }

  async updateUnitStatus(
    unitId: string,
    status: UnitStatus,
    requestId: string,
    actorId: string
  ): Promise<UnitWithRelations> {
    const existing = await this.client.unit.findUnique({
      where: { id: unitId },
    });

    if (!existing) {
      throw new NotFoundError('Unit', unitId);
    }

    if (['OCCUPIED', 'PENDING_VACATION', 'PENDING_INSPECTION'].includes(status)) {
      throw new ValidationError('Occupancy is managed through the lease lifecycle.');
    }

    if (['OCCUPIED', 'PENDING_VACATION', 'PENDING_INSPECTION'].includes(existing.status)) {
      throw new ConflictError('The status of an occupied unit cannot be changed here.');
    }

    const oldStatus = existing.status;

    return this.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM units WHERE id = ${unitId} FOR UPDATE`;
      if (await tx.lease.findFirst({ where: { unitId, status: { in: ['ACTIVE', 'SCHEDULED'] } }, select: { id: true } })) {
        throw new ConflictError('A committed lease controls this unit status');
      }
      const updated = await tx.unit.updateMany({
        where: { id: unitId, status: oldStatus },
        data: { status, updatedBy: actorId },
      });
      if (!updated.count) throw new ConflictError('Unit status changed during this request');
      const unit = await tx.unit.findUniqueOrThrow({ where: { id: unitId } });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: `UNIT_STATUS_${status}`,
        entity: 'Unit',
        entityId: unitId,
        oldValues: { status: oldStatus },
        newValues: { status },
        metadata: { updatedBy: actorId },
      });

      return this.getUnitById(unit.id, tx);
    });
  }

  private mapUnit(unit: Unit & { building?: Pick<Building, 'id' | 'name' | 'reference'> | null; property?: Pick<Property, 'id' | 'name' | 'reference'> }): UnitWithRelations {
    return {
      id: unit.id,
      propertyId: unit.propertyId,
      buildingId: unit.buildingId,
      reference: unit.reference,
      name: unit.name,
      unitType: unit.unitType,
      floor: unit.floor,
      roomNumber: unit.roomNumber,
      powerMeterNumber: unit.powerMeterNumber,
      bedrooms: unit.bedrooms,
      bathrooms: unit.bathrooms,
      selfContained: unit.selfContained,
      hasGarden: unit.hasGarden,
      hasParking: unit.hasParking,
      hasOwnCompound: unit.hasOwnCompound,
      genderNeutral: unit.genderNeutral,
      studentsAllowed: unit.studentsAllowed,
      description: unit.description,
      monthlyRent: String(unit.monthlyRent),
      depositAmount: unit.depositAmount ? String(unit.depositAmount) : null,
      status: unit.status,
      latitude: unit.latitude ? String(unit.latitude) : null,
      longitude: unit.longitude ? String(unit.longitude) : null,
      notes: unit.notes,
      createdBy: unit.createdBy,
      updatedBy: unit.updatedBy,
      createdAt: unit.createdAt.toISOString(),
      updatedAt: unit.updatedAt.toISOString(),
      building: unit.building ? {
        id: unit.building.id,
        name: unit.building.name,
        reference: unit.building.reference,
      } : undefined,
      property: unit.property ? {
        id: unit.property.id,
        name: unit.property.name,
        reference: unit.property.reference,
      } : undefined,
    };
  }
}

export const unitService = new UnitService(prisma);
