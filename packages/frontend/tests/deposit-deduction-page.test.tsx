import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DepositDeductionPage } from '@/features/leases/DepositDeductionPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiClient: api }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasRole: (role: string) => role === 'TENANT' }),
}));

it('lets the tenant acknowledge a published statement and dispute an item once delivery is verified', async () => {
  const row = {
    id: 'case-1',
    property: 'Synthetic property',
    leaseReference: 'UAT-LEASE',
    status: 'PUBLISHED',
    totalMinor: 5000,
    heldMinor: 15000,
    items: [
      {
        note: 'Broken latch',
        costReference: 'Quote UAT-01',
        amountMinor: 5000,
      },
    ],
  };
  api.get.mockResolvedValueOnce({ data: { cases: [row], hasMore: false } });
  api.get.mockResolvedValue({
    data: {
      cases: [
        {
          ...row,
          deliveredAt: new Date().toISOString(),
          deadline: '2099-11-01',
        },
      ],
      hasMore: false,
    },
  });
  api.post.mockResolvedValue({});
  render(<DepositDeductionPage />);
  await screen.findByText(/Broken latch/);
  expect(
    screen.queryByRole('button', { name: 'Approve statement' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Dispute an item' }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Acknowledge delivery' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/deposit-deductions/case-1/decision',
      { action: 'ACKNOWLEDGE' },
    ),
  );
  fireEvent.click(
    await screen.findByRole('button', { name: 'Dispute an item' }),
  );
  fireEvent.click(screen.getByRole('checkbox', { name: 'Broken latch' }));
  fireEvent.change(screen.getByLabelText('Reason'), {
    target: { value: 'The damage predates the move-in.' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenLastCalledWith(
      '/deposit-deductions/case-1/decision',
      {
        action: 'DISPUTE',
        itemIndexes: [0],
        reason: 'The damage predates the move-in.',
      },
    ),
  );
});
