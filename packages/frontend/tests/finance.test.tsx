import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  FinancialLedgerPage,
  FinancialSummary,
} from '@/features/finance/FinancialLedgerPage';

const mock = vi.hoisted(() => ({ get: vi.fn(), permission: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiClient: { get: mock.get } }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasPermission: mock.permission, hasRole: (role: string) => role === 'ADMIN' }),
}));

const entry = {
  id: 'entry-1',
  reference: 'RCH-2026-000001',
  effectiveDate: '2026-11-30',
  type: 'RENT_CHARGE',
  status: 'POSTED',
  amount: '50.05',
  outstanding: '50.05',
};

it('labels a reversed payment’s original receipt separately from its zero net recognition', async () => {
  const payment = {
    ...entry,
    reference: 'PAY-2026-000001',
    type: 'PAYMENT',
    status: 'REVERSED',
    amount: '0.00',
    originalAmount: '50.05',
    netRecognisedAmount: '0.00',
  };
  mock.permission.mockImplementation(
    (permission: string) => permission === 'finance:read',
  );
  mock.get.mockImplementation((path: string) =>
    Promise.resolve({
      data: path.endsWith('/entry-1')
        ? payment
        : {
            rows: path.endsWith('/payments') ? [payment] : [],
            total: 1,
            limit: 25,
          },
    }),
  );
  render(<FinancialLedgerPage />, { wrapper: MemoryRouter });
  fireEvent.click(screen.getByRole('button', { name: 'Payments' }));
  fireEvent.click(
    await screen.findByRole('button', { name: payment.reference }),
  );
  expect(
    screen.getByRole('columnheader', { name: 'Original payment (KES)' }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole('columnheader', { name: 'Net recognised (KES)' }),
  ).toBeInTheDocument();
  const amount = await screen.findByText('Net recognised', { exact: true });
  expect(amount.nextElementSibling).toHaveTextContent('KES 0.00');
  expect(
    screen.getByText('Original payment', { exact: true }).nextElementSibling,
  ).toHaveTextContent('KES 50.05');
});

beforeEach(() => {
  vi.resetAllMocks();
  mock.permission.mockReturnValue(true);
});

it('uses real register and detail response shapes, and resets pagination on search', async () => {
  mock.get.mockImplementation((path: string) =>
    Promise.resolve({
      data: path.endsWith('/summary')
        ? {
            businessDate: '2026-11-30',
            balances: { totalOutstanding: '50.05' },
            integrity: { negativeObligations: 0, negativePayments: null },
          }
        : path.endsWith('/entry-1')
          ? entry
          : { rows: [entry], total: 2, limit: 1 },
    }),
  );
  render(<FinancialLedgerPage />, { wrapper: MemoryRouter });
  expect(screen.getByText('Loading financial entries…')).toBeInTheDocument();
  await screen.findByText(entry.reference);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByText('Page 2 · 2 entries');
  fireEvent.change(screen.getByRole('textbox', { name: 'Reference' }), {
    target: { value: 'RCH' },
  });
  await screen.findByText('Page 1 · 2 entries');
  expect(mock.get).toHaveBeenCalledWith('/finance/ledger', {
    params: { page: 1, search: 'RCH' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Rent charges' }));
  fireEvent.click(await screen.findByRole('button', { name: entry.reference }));
  await screen.findByText('outstanding', { exact: true });
  expect(
    screen.getByRole('region', { name: 'Entry details' }),
  ).toHaveTextContent(entry.reference);
});

it('shows an empty register, an API error and permission denial', async () => {
  mock.permission.mockImplementation(
    (permission: string) => permission === 'finance:read',
  );
  mock.get.mockResolvedValue({ data: { rows: [], total: 0, limit: 25 } });
  const page = render(<FinancialLedgerPage />, { wrapper: MemoryRouter });
  expect(
    await screen.findByText('No financial entries found.'),
  ).toBeInTheDocument();
  mock.get.mockRejectedValue(new Error('Service unavailable'));
  fireEvent.click(screen.getByRole('button', { name: 'Payments' }));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  mock.permission.mockReturnValue(false);
  page.rerender(<FinancialLedgerPage />);
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Financial access is unavailable',
  );
});

it('loads a scoped lease summary and omits unavailable receipt totals', async () => {
  mock.get.mockResolvedValue({
    data: {
      businessDate: '2026-11-30',
      balances: { totalOutstanding: '12.34', netPayments: null },
      integrity: { negativeObligations: 0, negativePayments: null },
    },
  });
  render(<FinancialSummary path="/leases/lease-1/financial-summary" />);
  expect(await screen.findByText('KES 12.34')).toBeInTheDocument();
  expect(screen.queryByText('Net payments')).not.toBeInTheDocument();
  expect(mock.get).toHaveBeenCalledWith('/leases/lease-1/financial-summary', {
    params: {},
  });
});
