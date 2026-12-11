import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([
  { hostedUat: 'false', register: 'false', review: 'true', uatReview: 'true', expected: [false, false] },
  { hostedUat: 'false', register: 'true', review: 'false', uatReview: 'true', expected: [true, false] },
  { hostedUat: 'false', register: 'true', review: 'true', uatReview: 'false', expected: [true, true] },
  { hostedUat: 'true', register: 'false', review: 'false', uatReview: 'true', expected: [true, true] },
  { hostedUat: 'true', register: 'true', review: 'true', uatReview: 'false', expected: [true, false] },
])('gates the water meter controls for $hostedUat/$register/$review/$uatReview', async (flags) => {
  vi.stubEnv('DEV', false);
  vi.stubEnv('VITE_HOSTED_UAT', flags.hostedUat);
  vi.stubEnv('VITE_WATER_METER_ENABLED', flags.register);
  vi.stubEnv('VITE_WATER_METER_REVIEW_ENABLED', flags.review);
  vi.stubEnv('VITE_WATER_METER_REVIEW_UAT', flags.uatReview);

  const { showWaterMeterLinks, showWaterReviewLinks } = await import('@/features/water-meters/WaterMetersPage');
  expect([showWaterMeterLinks, showWaterReviewLinks]).toEqual(flags.expected);
});
