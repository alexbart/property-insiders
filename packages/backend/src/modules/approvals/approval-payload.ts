import { z } from 'zod';
import { CreateTenantRequestSchema } from '../tenants/tenant-schemas';
import { CreateLandlordRequestSchema, LandlordTypeEnum } from '../landlords/landlord-schemas';
import { vendorProfile } from '../vendors/vendor-router';

const email = z.string().trim().email().max(254).optional();
const landlord = z.object({
  type: LandlordTypeEnum, name: z.string().trim().min(1).max(255), email,
  identification: z.string().trim().min(1).max(100).optional(),
  registrationNo: z.string().trim().min(1).max(100).optional(),
}).strict().pipe(CreateLandlordRequestSchema);
const tenant = z.object({
  firstName: z.string(), lastName: z.string(), phoneNumber: z.string(), email,
}).strict().pipe(CreateTenantRequestSchema.safeExtend({ email }));

export const approvalPayload = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('TENANT_ONBOARDING'), data: tenant }),
  z.object({ kind: z.literal('LANDLORD_ONBOARDING'), data: landlord }),
  z.object({ kind: z.literal('VENDOR_ONBOARDING'), data: vendorProfile }),
  z.object({ kind: z.literal('FINANCIAL_REQUISITION'), data: z.object({
    amountKes: z.string().regex(/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?$/).refine((amount) => Number(amount) > 0),
    purpose: z.string().trim().min(1).max(500),
  }).strict() }),
]);
