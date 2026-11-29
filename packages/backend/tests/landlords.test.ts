import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { CreateLandlordRequestSchema } from '../src/modules/landlords/landlord-schemas';

describe('Landlord management', () => {
  it('requires authentication for the landlord directory', async () => {
    await request(createApp()).get('/api/landlords').expect(401);
  });

  it('requires registration details for a corporate landlord', () => {
    const landlord = { type: 'CORPORATE', name: 'Example Owner' };
    expect(CreateLandlordRequestSchema.safeParse(landlord).success).toBe(false);
    expect(CreateLandlordRequestSchema.safeParse({ ...landlord, registrationNo: 'EXAMPLE-1' }).success).toBe(true);
  });
});
