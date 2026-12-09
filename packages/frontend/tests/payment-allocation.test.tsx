import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PaymentAllocationPanel } from '@/features/finance/PaymentAllocationPanel';

const mock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  tenants: vi.fn(),
}));
vi.mock('@/lib/api', () => ({ apiClient: mock }));
vi.mock('@/features/tenants/api', () => ({
  tenantsApi: { list: mock.tenants },
}));

it('requires a verified tenant and explicit confirmation after validating the draft', async () => {
  const posted = vi.fn();
  mock.tenants.mockResolvedValue({
    tenants: [
      {
        id: 'tenant',
        reference: 'TEN-1',
        firstName: 'Example',
        lastName: 'Tenant',
      },
      {
        id: 'other-tenant',
        reference: 'TEN-2',
        firstName: 'Example',
        lastName: 'Tenant',
      },
    ],
  });
  mock.get.mockResolvedValue({
    data: {
      available: '10000.00',
      page: 1,
      hasNext: false,
      rows: [
        {
          id: 'charge',
          reference: 'RCH-1',
          leaseId: 'lease',
          leaseReference: 'LSE-1',
          dueDate: '2026-11-01',
          outstanding: '15000.00',
          suggested: '10000.00',
        },
      ],
    },
  });
  mock.post
    .mockResolvedValueOnce({
      data: {
        fingerprint: 'preview-key',
        remaining: '0.00',
        rows: [
          {
            rentChargeId: 'charge',
            reference: 'RCH-1',
            amount: '10000.00',
            outstandingAfter: '5000.00',
          },
        ],
      },
    })
    .mockResolvedValueOnce({ data: { remaining: '0.00' } });
  render(
    <PaymentAllocationPanel
      paymentId="payment"
      available="10000.00"
      onPosted={posted}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Allocate payment' }));
  expect(
    screen.getByRole('button', { name: 'Find eligible charges' }),
  ).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Find tenant'), {
    target: { value: 'Example Tenant' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Search tenants' }));
  await screen.findByRole('option', { name: 'TEN-1 · Example Tenant' });
  expect(screen.getByRole('option', { name: 'TEN-2 · Example Tenant' })).toBeVisible();
  expect(mock.tenants).toHaveBeenCalledWith({ search: 'Example Tenant', limit: 20 });
  fireEvent.change(screen.getByLabelText('Verified tenant'), {
    target: { value: 'tenant' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Find eligible charges' }),
  );
  fireEvent.click(await screen.findByRole('checkbox', { name: /RCH-1/ }));
  const preview = screen.getByRole('button', { name: 'Preview allocation' });
  expect(preview).toBeDisabled();
  fireEvent.change(screen.getByLabelText('KES to RCH-1'), {
    target: { value: '10000.01' },
  });
  expect(preview).toBeDisabled();
  fireEvent.click(
    screen.getByRole('button', { name: 'Suggest oldest due first' }),
  );
  fireEvent.click(preview);
  const confirm = await screen.findByRole('button', {
    name: 'Confirm allocation',
  });
  expect(screen.getByText(/RCH-1 · LSE-1.*KES 5000\.00 outstanding/)).toBeInTheDocument();
  expect(confirm).toBeDisabled();
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: 'I verified the tenant and these allocations.',
    }),
  );
  fireEvent.click(confirm);
  expect(await screen.findByText(/Allocation posted/)).toBeInTheDocument();
  expect(posted).toHaveBeenCalledOnce();
  expect(mock.post).toHaveBeenLastCalledWith(
    '/finance/payments/payment/allocations',
    {
      tenantId: 'tenant',
      items: [{ rentChargeId: 'charge', amount: '10000.00' }],
      fingerprint: 'preview-key',
      confirmed: true,
    },
    { headers: { 'Idempotency-Key': expect.any(String) } },
  );
});
