import { z } from 'zod';
import type { PrismaClient} from '@prisma/client';
import { Prisma } from '@prisma/client';
import type { AuditLogParams} from './audit.types';
import { ActorType, createAuditParams } from './audit.types';
import { prisma } from '@lib/prisma';
import { auditRequestDetails } from '@middleware/request-id';

type PrismaTransactionClient = Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'>;

type AuditLogPayload = Prisma.AuditLogGetPayload<object>;

export const auditActorSelect = {
  id: true,
  fullName: true,
  userRoles: { select: { role: { select: { name: true } } } },
} satisfies Prisma.UserSelect;

export function auditActorDetails(profile: Prisma.UserGetPayload<{ select: typeof auditActorSelect }>) {
  return { name: profile.fullName?.trim() || null, roles: profile.userRoles.map(({ role }) => role.name).sort() };
}

const snapshotSchema = z.object({ name: z.string().nullable(), roles: z.array(z.string()) });

export function readAuditActorSnapshot(metadata: Prisma.JsonValue) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const snapshot = snapshotSchema.safeParse(metadata['auditActorSnapshot']);
  return snapshot.success ? snapshot.data : null;
}

export class AuditService {
  constructor(private readonly client: PrismaClient) {}

  async log(params: AuditLogParams): Promise<void> {
    await this.logInTransaction(this.client, params);
  }

  async logInTransaction(tx: PrismaTransactionClient, params: AuditLogParams): Promise<void> {
    const sanitized = createAuditParams(params);
    const profile = sanitized.actorType === ActorType.USER && sanitized.userId
      ? await tx.user.findUnique({ where: { id: sanitized.userId }, select: auditActorSelect })
      : null;
    const metadata = { ...sanitized.metadata };
    delete metadata['auditActorSnapshot'];
    if (sanitized.actorType === ActorType.USER && sanitized.userId) {
      metadata['auditActorSnapshot'] = profile ? auditActorDetails(profile) : { name: null, roles: [] };
    }
    await tx.auditLog.create({
      data: {
        requestId: sanitized.requestId,
        ...auditRequestDetails(sanitized.requestId),
        userId: sanitized.userId ?? null,
        actorType: sanitized.actorType,
        action: sanitized.action,
        entity: sanitized.entity,
        entityId: sanitized.entityId ?? null,
        oldValues: (sanitized.oldValues ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        newValues: (sanitized.newValues ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        metadata: Object.keys(metadata).length ? metadata as Prisma.InputJsonObject : Prisma.JsonNull,
      },
    });
  }

  async findByRequestId(requestId: string): Promise<AuditLogPayload[]> {
    return this.client.auditLog.findMany({
      where: { requestId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async findByEntity(entity: string, entityId: string): Promise<AuditLogPayload[]> {
    return this.client.auditLog.findMany({
      where: { entity, entityId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findByUserId(userId: string, limit: number = 100): Promise<AuditLogPayload[]> {
    return this.client.auditLog.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }
}

export const auditService = new AuditService(prisma);