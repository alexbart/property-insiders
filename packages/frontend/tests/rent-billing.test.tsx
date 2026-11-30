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
        rows: [],
        eligible: 1,
        alreadyBilled: 0,
        skipped: 0,
        review: 0,
        total: '7500.00',
        fingerprint: 'signed-preview',
      },
    })
    .mockResolvedValueOnce({
      data: { status: 'COMPLETED', total: '7500.00', id: 'run-1' },
    });
  render(<RentBillingPage leaseId="lease-1" />, { wrapper: MemoryRouter });
  fireEvent.click(screen.getByRole('button', { name: 'Preview rent charges' }));
  const generate = await screen.findByRole('button', {
    name: 'Generate eligible charges',
  });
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
