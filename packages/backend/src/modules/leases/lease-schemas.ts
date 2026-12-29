import { z } from 'zod';

export const id = z.string().cuid().or(z.string().uuid());
export const date = z
  .string()
  .date()
  .transform((value) => new Date(value));
const money = z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/);
export const leaseType = z.enum(['FIXED_TERM', 'PERIODIC']);
export const leaseStatus = z.enum([
  'DRAFT',
  'SCHEDULED',
  'ACTIVE',
  'EXPIRED',
  'TERMINATED',
  'CANCELLED',
]);
const contractFields = z.object({
  leaseType,
  startDate: date,
  endDate: date.nullable().default(null),
  moveInDate: date.nullable().default(null),
  signedDate: date.nullable().default(null),
  monthlyRent: money,
  depositAmount: money,
  rentDueDay: z.number().int().min(1).max(31),
  currency: z.literal('KES').default('KES'),
  notes: z.string().trim().max(2000).nullable().default(null),
  terms: z.string().trim().max(10000).nullable().default(null),
});
export const contract = contractFields.refine(
  (v) =>
    (v.leaseType !== 'FIXED_TERM' || v.endDate !== null) &&
    (!v.endDate || v.endDate >= v.startDate),
  { message: 'Enter a valid inclusive lease period', path: ['endDate'] }
);

export const draft = z.object({ tenantId: id, unitId: id }).and(contract);
export const draftPatch = z
  .object({ tenantId: id, unitId: id })
  // Zod 4 applies defaults even inside optional fields. A PATCH must leave
  // omitted dates and contract text unchanged, including fixed-term end dates.
  .extend({
    ...contractFields.shape,
    endDate: contractFields.shape.endDate.removeDefault(),
    moveInDate: contractFields.shape.moveInDate.removeDefault(),
    signedDate: contractFields.shape.signedDate.removeDefault(),
    currency: contractFields.shape.currency.removeDefault(),
    notes: contractFields.shape.notes.removeDefault(),
    terms: contractFields.shape.terms.removeDefault(),
  })
  .partial();
export const reason = z.object({ reason: z.string().trim().min(1).max(1000) });
export const availability = z.object({
  unitId: id,
  startDate: date,
  endDate: date.optional(),
  leaseId: id.optional(),
  previousLeaseId: id.optional(),
});
export const list = z.object({
  propertyId: id.optional(),
  buildingId: id.optional(),
  unitId: id.optional(),
  tenantId: id.optional(),
  status: leaseStatus.optional(),
  leaseType: leaseType.optional(),
  from: date.optional(),
  to: date.optional(),
  expiringSoon: z.enum(['true', 'false']).optional(),
  search: z.string().trim().max(100).optional(),
  sort: z.enum(['newest', 'start', 'end']).default('newest'),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const documentMetadata = z.object({
  documentType: z.enum([
    'SIGNED_AGREEMENT',
    'RENEWAL_AGREEMENT',
    'AMENDMENT',
    'HANDOVER',
    'TERMINATION_AGREEMENT',
    'OTHER',
  ]),
  fileName: z.string().trim().min(1).max(255),
  storageKey: z.string().trim().min(1).max(500),
  contentType: z.enum(['application/pdf', 'image/jpeg', 'image/png']),
  sizeBytes: z
    .number()
    .int()
    .min(1)
    .max(10 * 1024 * 1024),
});
export type Contract = z.infer<typeof contract>;
export type Draft = z.infer<typeof draft>;
export type DraftPatch = z.infer<typeof draftPatch>;
export type LeaseQuery = z.infer<typeof list>;
export type DocumentMetadata = z.infer<typeof documentMetadata>;
