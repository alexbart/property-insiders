import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { CreateBuildingRequestSchema } from '../src/modules/buildings/building-schemas';
import { CreateUnitRequestSchema } from '../src/modules/units/unit-schemas';

describe('Building and unit management', () => {
  it('protects property and building inventory routes', async () => {
    const app = createApp();
    await request(app).get('/api/properties/example/buildings').expect(401);
    await request(app).get('/api/properties/example/units').expect(401);
    await request(app).get('/api/buildings/example/units').expect(401);
  });

  it('requires a building name and validates linked unit pricing', () => {
    expect(CreateBuildingRequestSchema.safeParse({ name: '' }).success).toBe(false);
    expect(CreateBuildingRequestSchema.safeParse({ name: 'Block A' }).success).toBe(true);
    const unit = { reference: 'A101', unitType: 'ONE_BEDROOM', buildingId: 'cm4testbuilding0000000000' };
    expect(CreateUnitRequestSchema.safeParse({ ...unit, monthlyRent: -1 }).success).toBe(false);
    expect(CreateUnitRequestSchema.safeParse({ ...unit, monthlyRent: 10000 }).success).toBe(true);
  });
});
