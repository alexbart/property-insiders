import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  ArrearsPage,
  ScopedArrearsSummary,
} from '@/features/finance/ArrearsPage';

const mocks = vi.hoisted(() => ({ get: vi.fn(), permission: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiClient: { get: mocks.get } }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasPermission: mocks.permission }),
}));

const summary = {
  businessDate: '2026-11-29',
  recordedThrough: '2026-11-30T11:00:00.000Z',
  mode: 'RESTATED_AS_OF_RECORDED_THROUGH',
  rawOutstanding: '4999.00',
  validOutstanding: '5000.00',
  validOverdue: '5000.00',
  notYetDue: '0.00',
  excludedOutstanding: '-1.00',
  excludedCount: 1,
  penaltyOutstanding: '0.00',
  originalRent: '15000.00',
  adjustedRent: '15000.00',
  allocatedRent: '10000.00',
  tenantsInArrears: 1,
  leasesInArrears: 1,
  overdueChargeCount: 1,
  leaseUnitFallbackCount: 1,
  unallocated: null,
  ageing: { DAYS_31_60: '5000.00' },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockReturnValue(true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('pins historical cutoffs across filtered reconciliation and CSV export', async () => {
  const download = vi.fn();
  const release = vi.fn();
  const OriginalURL = URL;
  vi.stubGlobal(
    'URL',
    class extends OriginalURL {
      static override createObjectURL() {
        return 'blob:arrears';
      }
      static override revokeObjectURL = release;
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(download);
  mocks.get.mockImplementation((path: string) =>
    Promise.resolve({
      data: path.endsWith('/summary')
        ? summary
        : path.endsWith('/options')
          ? { properties: [], buildings: [] }
          : path.endsWith('/export')
            ? new Blob(['CSV'])
            : { rows: [], total: 0, page: 1, limit: 25 },
    }),
  );
  render(
    <MemoryRouter>
      <ArrearsPage />
    </MemoryRouter>,
  );
  await screen.findByText('Balances on 2026-11-29');
  expect(screen.getByText('KES -1.00')).toBeInTheDocument();
  expect(screen.getByText(/invalid charges are excluded/)).toBeInTheDocument();
  expect(
    screen.queryByText('Organisation unallocated receipts'),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Reporting mode'), {
    target: { value: summary.mode },
  });
  fireEvent.change(screen.getByLabelText('Business date (Nairobi)'), {
    target: { value: summary.businessDate },
  });
  fireEvent.change(screen.getByLabelText('Recorded through (Nairobi input)'), {
    target: { value: '2026-11-30T14:00' },
  });
  fireEvent.change(screen.getByLabelText('Ageing'), {
    target: { value: 'DAYS_31_60' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  await waitFor(() =>
    expect(mocks.get).toHaveBeenCalledWith('/finance/arrears/summary', {
      params: expect.objectContaining({
        mode: summary.mode,
        bucket: 'DAYS_31_60',
        recordedThrough: '2026-11-30T14:00:00+03:00',
      }),
    }),
  );
  await screen.findByText('Balances on 2026-11-29');
  fireEvent.click(screen.getByRole('button', { name: 'Reconciliation' }));
  await waitFor(() =>
    expect(mocks.get).toHaveBeenCalledWith('/finance/arrears/integrity', {
      params: expect.objectContaining({
        bucket: 'DAYS_31_60',
        recordedThrough: summary.recordedThrough,
      }),
    }),
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Export reconciliation CSV' }),
  );
  await waitFor(() => expect(download).toHaveBeenCalledOnce());
  expect(release).toHaveBeenCalledWith('blob:arrears');
  expect(mocks.get).toHaveBeenCalledWith('/finance/arrears/export', {
    responseType: 'blob',
    params: expect.objectContaining({
      kind: 'integrity',
      bucket: 'DAYS_31_60',
      recordedThrough: summary.recordedThrough,
    }),
  });
});

it('keeps organisation data behind the read permission and loads a lease summary on request', async () => {
  mocks.permission.mockReturnValue(false);
  const view = render(
    <MemoryRouter>
      <ArrearsPage />
    </MemoryRouter>,
  );
  expect(screen.getByRole('alert')).toHaveTextContent(
    'requires administrator permission',
  );
  expect(mocks.get).not.toHaveBeenCalled();
  view.unmount();
  mocks.get.mockResolvedValue({ data: summary });
  render(
    <MemoryRouter>
      <ScopedArrearsSummary path="/leases/lease-1/financial-summary/arrears" />
    </MemoryRouter>,
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'View arrears and ageing' }),
  );
  expect(await screen.findByText('Balances on 2026-11-29')).toBeInTheDocument();
  expect(mocks.get).toHaveBeenLastCalledWith(
    '/leases/lease-1/financial-summary/arrears',
    {
      params: expect.objectContaining({ mode: 'AS_KNOWN_AT_TIME' }),
    },
  );
});

it('shows cleared tenants with repeated late settlements and filters the watchlist', async () => {
  mocks.get.mockImplementation((path: string) =>
    Promise.resolve({
      data: path.endsWith('/summary')
        ? summary
        : path.endsWith('/options')
          ? { properties: [], buildings: [] }
          : {
              rows: path.endsWith('/watchlist')
                ? [{
                    tenantId: 'tenant1',
                    tenantReference: 'TEN-001',
                    tenantName: 'Example tenant',
                    standing: 'GOOD_STANDING',
                    disputeStatus: 'UNDER_REVIEW',
                    validOverdue: '0.00',
                    validOutstanding: '0.00',
                    maximumOverdueDays: 0,
                    lateMonths: 3,
                    repeatedLateSettlement: true,
                    properties: ['Example property'],
                    units: ['A-101'],
                    leases: ['LS-001'],
                  }]
                : [],
              total: 1,
              page: 1,
              limit: 25,
            },
    }),
  );
  render(<MemoryRouter><ArrearsPage /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'View current watchlist' }));
  expect(await screen.findByText(/good standing.*3 late-settled months/i)).toBeInTheDocument();
  expect(screen.getByText('Payment dispute under review')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Dispute status'), { target: { value: 'UNDER_REVIEW' } });
  expect(screen.getByText(/Example property.*A-101.*LS-001/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Repeated late settlement'), {
    target: { value: 'true' },
  });
  await waitFor(() =>
    expect(mocks.get).toHaveBeenCalledWith('/finance/arrears/watchlist', {
      params: expect.objectContaining({ repeated: 'true', disputeStatus: 'UNDER_REVIEW', page: 1 }),
    }),
  );
});
