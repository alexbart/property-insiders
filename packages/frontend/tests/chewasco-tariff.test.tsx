import { describe, expect, it } from 'vitest';
import { previewChewascoTariff } from '@/features/water-meters/chewasco-tariffs';

describe('CHEWASCO progressive water tariffs', () => {
  it('reconciles the residential sample, 6 m³ at KES 50 plus 2 m³ at KES 70', () => {
    const estimate = previewChewascoTariff('residential', 8_000);
    expect(
      estimate.bands.map((band) => [band.usageLitres, band.amountMinor]),
    ).toEqual([
      [6_000, 30_000],
      [2_000, 14_000],
    ]);
    expect(estimate.totalMinor).toBe(44_000);
  });

  it('reconciles the commercial sample, excluding its separate meter rent', () => {
    const estimate = previewChewascoTariff('commercial', 94_000);
    expect(
      estimate.bands.map((band) => [band.usageLitres, band.amountMinor]),
    ).toEqual([
      [50_000, 425_000],
      [44_000, 462_000],
    ]);
    expect(estimate.totalMinor).toBe(887_000);
  });

  it.each([
    ['residential', 0, 0],
    ['residential', 6_000, 30_000],
    ['residential', 20_000, 128_000],
    ['residential', 50_000, 383_000],
    ['residential', 100_000, 908_000],
    ['residential', 300_000, 3_408_000],
    ['residential', 301_000, 3_422_000],
    ['commercial', 50_000, 425_000],
    ['commercial', 100_000, 950_000],
    ['commercial', 300_000, 3_450_000],
    ['commercial', 301_000, 3_464_000],
    ['commercial', 50_001, 425_011],
  ] as const)('calculates %s at %i litres', (category, litres, expected) => {
    expect(previewChewascoTariff(category, litres).totalMinor).toBe(expected);
  });

  it('rejects an invalid measured volume', () => {
    expect(() => previewChewascoTariff('residential', -1)).toThrow(RangeError);
  });
});
