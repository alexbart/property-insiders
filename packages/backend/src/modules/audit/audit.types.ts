import { z } from 'zod';

export enum ActorType {
  USER = 'USER',
  SYSTEM = 'SYSTEM',
  ANONYMOUS = 'ANONYMOUS',
}

export interface AuditLogParams {
  requestId: string;
  userId?: string;
  actorType?: ActorType;
  action: string;
  entity: string;
  entityId?: string;
  oldValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface AuditLogRecord {
  id: string;
  requestId: string;
  userId: string | null;
  actorType: ActorType;
  action: string;
  entity: string;
  entityId: string | null;
  oldValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
}

const sensitiveKeys = [
  'password',
  'secret',
  'token',
  'key',
  'apikey',
  'accesstoken',
  'refreshtoken',
  'creditcard',
  'cvv',
  'ssn',
  'nationalid',
  'identificationnumber',
];

function redactValues(values: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!values) return undefined;

  const redacted: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(values)) {
    const lowerKey = key.toLowerCase();
    const isSensitive = sensitiveKeys.some((sk) => lowerKey.includes(sk));

    if (isSensitive) {
      redacted[key] = '[REDACTED]';
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      redacted[key] = redactValues(value as Record<string, unknown>);
    } else {
      redacted[key] = value;
    }
  }

  return redacted;
}

export interface SanitizedAuditParams {
  requestId: string;
  userId?: string;
  actorType: ActorType;
  action: string;
  entity: string;
  entityId?: string;
  oldValues?: Record<string, unknown> | undefined;
  newValues?: Record<string, unknown> | undefined;
  metadata?: Record<string, unknown> | undefined;
}

export function createAuditParams(params: AuditLogParams): SanitizedAuditParams {
  return {
    ...params,
    actorType: params.actorType ?? ActorType.SYSTEM,
    oldValues: redactValues(params.oldValues),
    newValues: redactValues(params.newValues),
  };
}

export const AuditLogParamsSchema = z.object({
  requestId: z.string().uuid(),
  userId: z.string().optional(),
  actorType: z.nativeEnum(ActorType).default(ActorType.SYSTEM),
  action: z.string().min(1).max(100),
  entity: z.string().min(1).max(100),
  entityId: z.string().optional(),
  oldValues: z.record(z.string(), z.unknown()).optional(),
  newValues: z.record(z.string(), z.unknown()).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type AuditLogParamsInput = z.input<typeof AuditLogParamsSchema>;
export type AuditLogParamsOutput = z.output<typeof AuditLogParamsSchema>;
