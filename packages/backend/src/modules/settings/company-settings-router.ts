import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authorizeAdmin, authorizePermission } from '@middleware/authorize';
import { ConflictError } from '@middleware/error-handler';
import { auditService } from '@modules/audit/audit.service';
import { ActorType } from '@modules/audit/audit.types';
import { Permission } from '@security/permissions';

const defaults = {
  companyName: 'Property Insiders Commercial Agency Ltd.',
  logoUrl: '',
  supportEmail: '',
  phone: '',
  address: '',
  revision: 0,
};

const fields = {
  companyName: true, logoUrl: true, supportEmail: true, phone: true, address: true, revision: true,
} as const;

const schema = z.object({
  companyName: z.string().trim().min(1).max(120),
  logoUrl: z.string().trim().max(2048).refine((value) => {
    if (!value) return true;
    const url = URL.parse(value);
    return url?.protocol === 'https:' && !url.username && !url.password;
  }, 'Enter an HTTPS logo URL without credentials'),
  supportEmail: z.string().trim().max(254).pipe(z.union([z.literal(''), z.string().email()])),
  phone: z.string().trim().max(32).regex(/^(?:\+?[0-9][0-9 ().-]*)?$/),
  address: z.string().trim().max(500),
  revision: z.number().int().min(0).max(2147483646),
}).strict();

export const companySettingsRouter = Router();
companySettingsRouter.use(
  asyncHandler(authenticate),
  asyncHandler(authorizeAdmin()),
  asyncHandler(authorizePermission(Permission.SYSTEM_ADMIN)),
  (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); },
);

companySettingsRouter.get('/', asyncHandler(async (_req, res) => {
  const settings = await prisma.companySettings.findUnique({ where: { id: 1 }, select: fields });
  res.json(settings ?? defaults);
}));

companySettingsRouter.put('/', asyncHandler(async (req, res) => {
  const { revision, ...values } = schema.parse(req.body);
  const saved = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended('company-settings', 0))`;
    const previous = await tx.companySettings.findUnique({ where: { id: 1 }, select: fields }) ?? defaults;
    if (previous.revision !== revision) throw new ConflictError('Settings changed. Reload before saving again.');
    const data = { ...values, revision: revision + 1 };
    const updated = await tx.companySettings.upsert({
      where: { id: 1 }, create: { id: 1, ...data }, update: data, select: fields,
    });
    await auditService.logInTransaction(tx, {
      requestId: req.id, userId: req.user!.id, actorType: ActorType.USER,
      action: 'COMPANY_SETTINGS_UPDATED', entity: 'CompanySettings', entityId: '1',
      oldValues: previous, newValues: updated,
    });
    return updated;
  });
  res.json(saved);
}));
