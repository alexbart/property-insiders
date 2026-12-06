import type { PrismaClient} from '@prisma/client';
import { Prisma } from '@prisma/client';
import type { AuditLogParams} from './audit.types';
import { createAuditParams } from './audit.types';
import { prisma } from '@lib/prisma';
import { auditRequestIp } from '@middleware/request-id';

type PrismaTransactionClient = Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'>;

type AuditLogPayload = Prisma.AuditLogGetPayload<object>;

export class AuditService {
  constructor(private readonly client: PrismaClient) {}

  async log(params: AuditLogParams): Promise<void> {
    const sanitized = createAuditParams(params);
    await this.client.auditLog.create({
      data: {
        requestId: sanitized.requestId,
        ipAddress: auditRequestIp(sanitized.requestId),
        userId: sanitized.userId ?? null,
        actorType: sanitized.actorType,
        action: sanitized.action,
        entity: sanitized.entity,
        entityId: sanitized.entityId ?? null,
        oldValues: (sanitized.oldValues ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        newValues: (sanitized.newValues ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        metadata: (sanitized.metadata ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      },
    });
  }

  async logInTransaction(tx: PrismaTransactionClient, params: AuditLogParams): Promise<void> {
    const sanitized = createAuditParams(params);
    await tx.auditLog.create({
      data: {
        requestId: sanitized.requestId,
        ipAddress: auditRequestIp(sanitized.requestId),
        userId: sanitized.userId ?? null,
        actorType: sanitized.actorType,
        action: sanitized.action,
        entity: sanitized.entity,
        entityId: sanitized.entityId ?? null,
        oldValues: (sanitized.oldValues ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        newValues: (sanitized.newValues ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        metadata: (sanitized.metadata ?? Prisma.JsonNull) as Prisma.InputJsonValue,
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