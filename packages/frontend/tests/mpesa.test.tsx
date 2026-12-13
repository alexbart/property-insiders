import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  MpesaCapturePage,
  MpesaPaymentDetailPage,
} from '@/features/finance/MpesaPaymentsPage';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  userId: 'maker',
}));
vi.mock('@/lib/api', () => ({
  apiClient: { get: mocks.get, post: mocks.post },
}));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: mocks.userId }, hasPermission: () => true }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.userId = 'maker';
});

it('submits exact KES and Nairobi time and reuses the request key after a failure', async () => {
  mocks.get.mockResolvedValue({ data: { tenants: [] } });
  mocks.post
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce({ data: { id: 'payment-id' } });
  render(
    <MemoryRouter initialEntries={['/finance/mpesa/new']}>
      <Routes>
        <Route path="/finance/mpesa/new" element={<MpesaCapturePage />} />
        <Route path="/finance/mpesa/:id" element={<p>Capture saved</p>} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText('Transaction code'), {
    target: { value: 'MPESA123' },
  });
  fireEvent.change(screen.getByLabelText('Amount received (KES)'), {
    target: { value: '10000.01' },
  });
  fireEvent.change(screen.getByLabelText('Transaction time (Nairobi)'), {
    target: { value: '2026-11-31 12:10' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save for confirmation' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Enter a valid Nairobi date and time');
  expect(mocks.post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Transaction time (Nairobi)'), {
    target: { value: '2026-11-29 12:10' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Save for confirmation' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'payment request failed',
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Save for confirmation' }),
  );
  expect(await screen.findByText('Capture saved')).toBeInTheDocument();
  const [first, second] = mocks.post.mock.calls;
  expect(first).toEqual([
    '/finance/payment-captures',
    {
      code: 'MPESA123',
      amount: '10000.01',
      transactionAt: '2026-11-29T12:10:00+03:00',
    },
    { headers: { 'Idempotency-Key': expect.any(String) } },
  ]);
  expect(second).toEqual(first);
});

it('hides confirmation from the maker and requires explicit verification for a reviewer', async () => {
  const time = '2026-11-29T09:10:00Z';
  const payment = {
    id: 'p',
    reference: 'PAY-2026-000001',
    capturedBy: 'maker',
    capturedByName: 'Capture Operator',
    status: 'PENDING_CONFIRMATION',
    transactionAt: time,
    recordedAt: time,
    confirmedAt: null,
    originalAmount: '10000.01',
    netRecognisedAmount: '0.00',
    allocated: '0.00',
    unallocated: '0.00',
    unidentified: true,
    events: [{ action: 'PAYMENT_CAPTURED', userId: 'maker', actorName: 'Capture Operator', requestId: 'capture', createdAt: time, reason: null }],
  };
  mocks.get.mockImplementation((path: string) => Promise.resolve({
    data: path.endsWith('/allocations') ? { rows: [], page: 1, hasNext: false } : payment,
  }));
  const show = () =>
    render(
      <MemoryRouter initialEntries={['/finance/mpesa/p']}>
        <Routes>
          <Route
            path="/finance/mpesa/:id"
            element={<MpesaPaymentDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    );
  const maker = show();
  await screen.findByText(
    'A different administrator must confirm this payment.',
  );
  expect(
    screen.queryByRole('button', { name: 'Confirm payment' }),
  ).not.toBeInTheDocument();
  expect(screen.getByText('Capture Operator', { exact: true })).toBeVisible();
  expect(screen.getByText(/payment captured.*Capture Operator/i)).toBeVisible();
  expect(screen.queryByText('maker', { exact: true })).not.toBeInTheDocument();
  maker.unmount();
  mocks.userId = 'checker';
  mocks.post.mockResolvedValue({ data: { id: 'p', status: 'CONFIRMED' } });
  show();
  const confirm = await screen.findByRole('button', {
    name: 'Confirm payment',
  });
  expect(confirm).toBeDisabled();
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: 'I verified the original M-Pesa evidence.',
    }),
  );
  fireEvent.click(confirm);
  expect(mocks.post).toHaveBeenCalledWith(
    '/finance/payment-captures/p/confirm',
    { verified: true },
  );
});


it('preloads named tenants and refreshes available leases when the suggested tenant changes', async () => {
  mocks.get.mockImplementation(async (url: string, options?: { params?: { tenantId?: string } }) => {
    if (url.startsWith('/tenants')) return { data: { tenants: [
      { id: 'a', reference: 'TEN-001', firstName: 'Amina', middleName: 'Jane', lastName: 'Example' },
      { id: 'b', reference: 'TEN-002', firstName: 'Brian', lastName: 'Example' },
    ] } };
    return { data: { leases: options?.params?.tenantId === 'a'
      ? [{ id: 'lease-a', reference: 'LSE-001' }]
      : [{ id: 'lease-b', reference: 'LSE-002' }] } };
  });
  render(<MemoryRouter><MpesaCapturePage /></MemoryRouter>);
  expect(await screen.findByRole('option', { name: 'TEN-001 · Amina Jane Example' })).toBeVisible();
  fireEvent.change(screen.getByLabelText('Suggested tenant'), { target: { value: 'a' } });
  expect(await screen.findByRole('option', { name: 'LSE-001' })).toBeVisible();
  fireEvent.change(screen.getByLabelText('Suggested lease'), { target: { value: 'lease-a' } });
  fireEvent.change(screen.getByLabelText('Suggested tenant'), { target: { value: 'b' } });
  expect(screen.getByLabelText('Suggested lease')).toHaveValue('');
  expect(await screen.findByRole('option', { name: 'LSE-002' })).toBeVisible();
  expect(screen.queryByRole('option', { name: 'LSE-001' })).toBeNull();
});
