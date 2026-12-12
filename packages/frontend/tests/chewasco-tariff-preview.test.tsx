import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ChewascoTariffPreview } from '@/features/water-meters/ChewascoTariffPreview';

it('shows progressive water and tenant estimates for the selected meter cycle', () => {
  render(
    <ChewascoTariffPreview
      periods={[
        {
          id: 'occupied',
          serial: 'UAT-RES',
          from: '2026-10-30',
          to: '2026-11-30',
          litres: 8_000,
          vacant: false,
        },
        {
          id: 'vacant',
          serial: 'UAT-COM',
          from: '2026-10-17',
          to: '2026-11-17',
          litres: 94_000,
          vacant: true,
        },
      ]}
    />,
  );
  fireEvent.change(screen.getByLabelText('Meter cycle'), {
    target: { value: 'occupied' },
  });
  fireEvent.change(screen.getByLabelText('Billing category'), {
    target: { value: 'residential' },
  });
  expect(
    screen.getByText(/Tenant estimate: KES\s*440\.00/),
  ).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('Meter cycle'), {
    target: { value: 'vacant' },
  });
  fireEvent.change(screen.getByLabelText('Billing category'), {
    target: { value: 'commercial' },
  });
  expect(
    screen.getByText(/Water estimate: KES\s*8,870\.00/),
  ).toBeInTheDocument();
  expect(screen.getByText(/Tenant estimate: KES\s*0\.00/)).toBeInTheDocument();
});
