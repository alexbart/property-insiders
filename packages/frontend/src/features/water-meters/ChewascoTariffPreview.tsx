import { useState } from 'react';
import {
  previewChewascoTariff,
  type ChewascoCategory,
} from './chewasco-tariffs';
import { waterMoney } from './WaterReview';

type Period = {
  id: string;
  serial: string;
  from: string;
  to: string;
  litres: number;
  vacant: boolean;
};

export function ChewascoTariffPreview({ periods }: { periods: Period[] }) {
  const [selection, setSelection] = useState('');
  const [category, setCategory] = useState<ChewascoCategory | ''>('');
  const period = periods.find((row) => row.id === selection);
  const estimate =
    period && category
      ? previewChewascoTariff(category, period.litres)
      : undefined;
  return (
    <section
      className="space-y-3 rounded-lg border p-4"
      aria-label="CHEWASCO tariff preview"
    >
      <h2 className="text-lg font-semibold">CHEWASCO tariff preview</h2>
      <p>
        UAT estimate for one complete meter cycle. Verify the supplier account
        category and tariff period before comparing bills. Meter rent and other
        fees are separate.
      </p>
      {!periods.length ? (
        <p>No complete, verified monthly cycles are available for this unit.</p>
      ) : (
        <div className="flex flex-wrap gap-4">
          <label className="grid gap-1">
            Meter cycle
            <select
              className="rounded border p-2"
              value={period ? selection : ''}
              onChange={(event) => setSelection(event.target.value)}
            >
              <option value="">Select a cycle</option>
              {periods.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.serial} · {row.from} to {row.to}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            Billing category
            <select
              className="rounded border p-2"
              value={category}
              onChange={(event) => {
                const value = event.target.value;
                setCategory(
                  value === 'residential' || value === 'commercial'
                    ? value
                    : '',
                );
              }}
            >
              <option value="">Select a category</option>
              <option value="residential">Domestic / Residential</option>
              <option value="commercial">Commercial</option>
            </select>
          </label>
        </div>
      )}
      {period && estimate && (
        <>
          <p>
            {period.litres / 1000} m³ · {period.vacant ? 'Vacant' : 'Occupied'}
          </p>
          {estimate.bands.length > 0 && (
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th scope="col">Consumption band</th>
                  <th scope="col">Usage (m³)</th>
                  <th scope="col">KES/m³</th>
                  <th scope="col">Estimate</th>
                </tr>
              </thead>
              <tbody>
                {estimate.bands.map((band) => (
                  <tr key={band.fromLitres}>
                    <th scope="row">
                      {band.fromLitres / 1000} to{' '}
                      {Number.isFinite(band.throughLitres)
                        ? band.throughLitres / 1000
                        : 'above'}
                    </th>
                    <td>{band.usageLitres / 1000}</td>
                    <td>{band.rateKesPerM3}</td>
                    <td>{waterMoney(band.amountMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p>Water estimate: {waterMoney(estimate.totalMinor)}</p>
          <p>
            Tenant estimate:{' '}
            {waterMoney(period.vacant ? 0 : estimate.totalMinor)}
          </p>
        </>
      )}
    </section>
  );
}
