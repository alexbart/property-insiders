import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { CreatePropertyRequestSchema } from '../src/modules/properties/property-schemas';

describe('Property and ownership management', () => {
  it('requires authentication for the property directory and ownership records', async () => {
    const app = createApp();
    await request(app).get('/api/properties').expect(401);
    await request(app).get('/api/properties/example/owners').expect(401);
  });

  it('accepts stored landlord IDs and rejects ownership above 100 percent', () => {
    const share = { landlordId: 'cm4testlandlord00000000000', percentage: 60, startDate: '2026-01-01T00:00:00Z' };
    expect(CreatePropertyRequestSchema.safeParse({ name: 'Example Court', ownershipShares: [share] }).success).toBe(true);
    expect(CreatePropertyRequestSchema.safeParse({ name: 'Example Court', ownershipShares: [share, share] }).success).toBe(false);
  });
});
