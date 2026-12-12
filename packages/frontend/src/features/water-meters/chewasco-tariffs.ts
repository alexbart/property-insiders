export type ChewascoCategory = 'residential' | 'commercial';

type Band = { throughLitres: number; rateKesPerM3: number };

const upperBands: readonly Band[] = [
  { throughLitres: 100_000, rateKesPerM3: 105 },
  { throughLitres: 300_000, rateKesPerM3: 125 },
  { throughLitres: Infinity, rateKesPerM3: 140 },
];

const schedules: Record<ChewascoCategory, readonly Band[]> = {
  residential: [
    { throughLitres: 6_000, rateKesPerM3: 50 },
    { throughLitres: 20_000, rateKesPerM3: 70 },
    { throughLitres: 50_000, rateKesPerM3: 85 },
    ...upperBands,
  ],
  commercial: [{ throughLitres: 50_000, rateKesPerM3: 85 }, ...upperBands],
};

export function previewChewascoTariff(
  category: ChewascoCategory,
  litres: number,
) {
  if (!Number.isSafeInteger(litres) || litres < 0 || litres > 2_147_483_647) {
    throw new RangeError('Enter a nonnegative whole-litre meter volume.');
  }
  let fromLitres = 0;
  let tenthsOfCent = 0;
  let roundedMinor = 0;
  const bands = [];
  for (const { throughLitres, rateKesPerM3 } of schedules[category]) {
    const usageLitres = Math.min(litres, throughLitres) - fromLitres;
    if (usageLitres <= 0) break;
    tenthsOfCent += usageLitres * rateKesPerM3;
    const nextMinor = Math.round(tenthsOfCent / 10);
    bands.push({
      fromLitres,
      throughLitres,
      usageLitres,
      rateKesPerM3,
      amountMinor: nextMinor - roundedMinor,
    });
    roundedMinor = nextMinor;
    fromLitres = throughLitres;
  }
  return { bands, totalMinor: roundedMinor };
}
