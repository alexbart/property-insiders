import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DepositDeductionPage } from '@/features/leases/DepositDeductionPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), role: 'TENANT' }));
vi.mock('@/lib/api', () => ({ apiClient: api }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasRole: (role: string) => role === api.role }),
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

it('preloads eligible leases and resets the optional report when switching leases', async () => {
  api.role = 'CARETAKER';
  api.get.mockReset().mockImplementation(async (path, config) => ({
    data:
      path === '/deposit-deductions'
        ? { cases: [], hasMore: false }
        : {
            options: config.params.leaseReference
              ? [
                  {
                    id: 'report-' + config.params.leaseReference,
                    label: config.params.leaseReference + '-DMG-001',
                  },
                ]
              : [
                  { id: 'LSE-1', label: 'LSE-1 · North · A1' },
                  { id: 'LSE-2', label: 'LSE-2 · South · B1' },
                ],
          },
  }));
  try {
    render(<DepositDeductionPage />);
    const leases = screen.getByRole('combobox', { name: 'Lease reference' });
    expect(
      screen.getByRole('combobox', { name: 'Damage report (optional)' }),
    ).toBeDisabled();
    await screen.findByRole('option', { name: 'LSE-1 · North · A1' });
    fireEvent.change(leases, { target: { value: 'LSE-1' } });
    await screen.findByRole('option', { name: 'LSE-1-DMG-001' });
    fireEvent.change(
      screen.getByRole('combobox', { name: 'Damage report (optional)' }),
      { target: { value: 'report-LSE-1' } },
    );
    fireEvent.change(leases, { target: { value: 'LSE-2' } });
    await screen.findByRole('option', { name: 'LSE-2-DMG-001' });
    expect(
      screen.getByRole('combobox', { name: 'Damage report (optional)' }),
    ).toHaveValue('');
    expect(
      screen.queryByRole('option', { name: 'LSE-1-DMG-001' }),
    ).not.toBeInTheDocument();
  } finally {
    api.role = 'TENANT';
  }
});

it('shows published landlord particulars without evidence or workflow controls', async () => {
  api.role = 'LANDLORD';
  api.get.mockReset().mockResolvedValue({
    data: {
      cases: [{
        id: 'case-1', leaseReference: 'LSE-2026-0002', property: 'Synthetic property',
        status: 'PUBLISHED', particulars: [
          { note: 'Entry-door scuff', amountMinor: 10000 },
          { note: 'Broken latch', amountMinor: 25000 },
        ],
      }],
      hasMore: false,
    },
  });
  try {
    render(<DepositDeductionPage />);
    expect(await screen.findByText(/Entry-door scuff.*100[.]00/)).toBeVisible();
    expect(screen.getByText(/Broken latch.*250[.]00/)).toBeVisible();
    expect(screen.queryByText(/Verified held|Dispute on items/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /photo|approve|return|submit|dispute/i })).not.toBeInTheDocument();
  } finally {
    api.role = 'TENANT';
  }
});
