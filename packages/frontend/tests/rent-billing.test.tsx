import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { RentBillingPage } from '@/features/finance/RentBillingPage';

const mock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiClient: mock }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasPermission: () => true }),
}));

it('previews a lease charge and requires verified terms before posting', async () => {
  mock.post
    .mockResolvedValueOnce({
      data: {
        rows: [
          {
            leaseId: 'lease-1',
            reference: 'UAT-MOVE-IN',
            tenant: 'Test tenant',
            property: 'Test property',
            building: null,
            unit: 'A1',
            calculation: {
              status: 'ELIGIBLE',
              monthlyRent: '3800.00',
              billableDays: 13,
              prorationDivisor: 30,
              periodStart: '2026-12-19',
              periodEnd: '2026-12-31',
              amount: '1646.67',
              moveIn: { depositAmount: '3800.00', total: '5446.67' },
            },
          },
        ],
        eligible: 1,
        alreadyBilled: 0,
        skipped: 0,
        review: 0,
        total: '1646.67',
        fingerprint: 'signed-preview',
      },
    })
    .mockResolvedValueOnce({
      data: { status: 'COMPLETED', total: '1646.67', id: 'run-1' },
    });
  render(<RentBillingPage leaseId="lease-1" />, { wrapper: MemoryRouter });
  fireEvent.click(screen.getByRole('button', { name: 'Preview rent charges' }));
  const generate = await screen.findByRole('button', {
    name: 'Generate eligible charges',
  });
  expect(
    screen.getByRole('columnheader', { name: 'Move-in deposit (KES)' }),
  ).toBeVisible();
  expect(
    screen.getByRole('columnheader', { name: 'Move-in total (KES)' }),
  ).toBeVisible();
  expect(screen.getByText('3800.00 × 13 ÷ 30')).toBeVisible();
  expect(screen.getByRole('cell', { name: '5446.67' })).toBeVisible();
  expect(generate).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(generate);
  expect(
    await screen.findByRole('link', { name: 'View billing run' }),
  ).toHaveAttribute('href', '/finance/billing/runs/run-1');
  expect(mock.post).toHaveBeenLastCalledWith(
    '/leases/lease-1/rent-charges/generate',
    expect.objectContaining({
      leaseIds: ['lease-1'],
      verifiedTerms: true,
      fingerprint: 'signed-preview',
    }),
    expect.objectContaining({
      headers: expect.objectContaining({
        'Idempotency-Key': expect.any(String),
      }),
    }),
  );
});
