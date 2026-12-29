import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { GarbageFeePreviewPage } from '@/features/finance/GarbageFeePreviewPage';

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiClient: api }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasPermission: () => true }),
}));

it('opts in an eligible property and shows turnover, duplicate prevention and free vacancy', async () => {
  api.get.mockResolvedValueOnce({
    data: {
      properties: [
        {
          id: 'property',
          name: 'UAT Residential',
          reference: 'UAT-P',
          garbageFeeStartMonth: null,
        },
      ],
    },
  });
  api.put.mockResolvedValueOnce({ data: { startMonth: '2030-11' } });
  api.get.mockResolvedValueOnce({
    data: {
      month: '2030-11',
      monthDays: 30,
      monthlyAmount: '200.00',
      calculatedAt: '2030-11-01T10:00:00Z',
      provisional: true,
      rows: [
        {
          unitId: 'unit',
          unitReference: 'UAT-U',
          vacantDays: 2,
          vacantEstimate: '0.00',
          tenantEstimate: '400.00',
          reviewReason: null,
          allocations: [
            { leaseReference: 'OUT', days: 12, estimate: '200.00' },
            { leaseReference: 'IN', days: 15, estimate: '200.00' },
            { leaseReference: 'RENEW', days: 1, estimate: '0.00' },
          ],
        },
        {
          unitId: 'vacant', unitReference: 'EMPTY', vacantDays: 30,
          vacantEstimate: '0.00', tenantEstimate: '0.00', reviewReason: null, allocations: [],
        },
      ],
    },
  });
  render(
    <MemoryRouter>
      <GarbageFeePreviewPage />
    </MemoryRouter>,
  );
  await screen.findByRole('option', { name: 'UAT Residential (UAT-P)' });
  fireEvent.change(screen.getByLabelText('Residential property'), {
    target: { value: 'property' },
  });
  fireEvent.change(screen.getByLabelText('Billing month'), {
    target: { value: '2030-11' },
  });
  expect(screen.getByRole('button', { name: 'Preview fee' })).toBeDisabled();
  fireEvent.click(
    screen.getByRole('button', { name: 'Opt in from selected month' }),
  );
  expect(api.put).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm opt-in' }));
  await screen.findByText('Opted in from 2030-11.');
  expect(api.put).toHaveBeenCalledWith('/finance/garbage-fee/opt-in', {
    propertyId: 'property',
    month: '2030-11',
  });
  fireEvent.click(screen.getByRole('button', { name: 'Preview fee' }));
  expect(await screen.findByText('KES 400.00')).toBeInTheDocument();
  expect(screen.getByText(/RENEW .*1 day .*Tenant already counted/)).toBeInTheDocument();
  expect(screen.getByText(/authorised and audited/)).toBeInTheDocument();
  expect(screen.queryByText('Unallocated vacancy')).not.toBeInTheDocument();
  expect(screen.getByText('KES 0.00')).toBeInTheDocument();
  expect(screen.getByText(/OUT .*12 days/)).toBeInTheDocument();
  expect(screen.getByText(/IN .*15 days/)).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: /post|charge/i }),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Billing month'), {
    target: { value: '2030-10' },
  });
  await waitFor(() =>
    expect(screen.queryByText('KES 400.00')).not.toBeInTheDocument(),
  );
  expect(screen.getByRole('button', { name: 'Preview fee' })).toBeDisabled();
});


it('approves the exact displayed UAT proposal without offering posting', async () => {
  const fingerprint = 'a'.repeat(64);
  api.get.mockResolvedValueOnce({ data: { properties: [{
    id: 'property', name: 'UAT Residential', reference: 'UAT-P', garbageFeeStartMonth: '2020-11',
  }] } });
  api.get.mockResolvedValueOnce({ data: {
    month: '2020-11', monthDays: 30, monthlyAmount: '200.00', calculatedAt: '2020-12-01T07:00:00Z',
    provisional: false, fingerprint, approvalEnabled: true, canPrepare: true,
    proposal: { id: 'proposal', status: 'PENDING', canApprove: true },
    rows: [],
  } });
  api.post.mockResolvedValueOnce({ data: { id: 'proposal', status: 'APPROVED', canApprove: false } });
  render(<MemoryRouter><GarbageFeePreviewPage /></MemoryRouter>);
  await screen.findByRole('option', { name: 'UAT Residential (UAT-P)' });
  fireEvent.change(screen.getByLabelText('Residential property'), { target: { value: 'property' } });
  fireEvent.change(screen.getByLabelText('Billing month'), { target: { value: '2020-11' } });
  fireEvent.click(screen.getByRole('button', { name: 'Preview fee' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Approve proposed fees' }));
  expect(api.post).toHaveBeenCalledWith('/finance/garbage-fee/proposals/approve', {
    propertyId: 'property', month: '2020-11', fingerprint,
  });
  expect(await screen.findByText('Approved in UAT. Posting is disabled.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /post|charge/i })).not.toBeInTheDocument();
});
