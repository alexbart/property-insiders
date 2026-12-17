import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api', () => ({
  apiClient: { get: mocks.get, post: mocks.post },
}));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({
    hasPermission: (permission: string) =>
      permission === 'finance:payment_capture',
  }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

it('opens a sandbox callback and attaches SMS as evidence on that receipt', async () => {
  vi.stubEnv('VITE_DARAJA_SANDBOX_ENABLED', 'true');
  const { DarajaSandboxPage, darajaSandboxPath } =
    await import('@/features/finance/DarajaSandboxPage');
  const receipt = {
    id: 'fixture',
    shortcode: '600996',
    transactionCode: 'TEST123456',
    amount: '17.00',
    accountReference: 'PI-TEST',
    receivedAt: '2026-12-17T00:00:00.000Z',
    transactionAt: '2026-12-17T00:00:00.000Z',
    conflictAt: null,
    _count: { sms: 0 },
  };
  const text = 'TEST123456 Confirmed. Ksh17.00 received in the Daraja sandbox.';
  const stored = [{ id: 'sms-one', text, recordedAt: receipt.receivedAt }];
  mocks.get
    .mockResolvedValueOnce({ data: { rows: [receipt], total: 1, page: 1 } })
    .mockResolvedValueOnce({
      data: { ...receipt, suggestedLease: null, sms: [] },
    })
    .mockResolvedValueOnce({
      data: { ...receipt, suggestedLease: null, sms: stored },
    });
  mocks.post.mockResolvedValue({ data: { created: true } });
  render(
    <MemoryRouter initialEntries={[darajaSandboxPath]}>
      <Routes>
        <Route path={darajaSandboxPath} element={<DarajaSandboxPage />} />
        <Route
          path={darajaSandboxPath + '/:id'}
          element={<DarajaSandboxPage />}
        />
      </Routes>
    </MemoryRouter>,
  );

  fireEvent.click(
    await screen.findByRole('link', { name: receipt.transactionCode }),
  );
  await screen.findByText('Callback ' + receipt.transactionCode);
  fireEvent.change(screen.getByLabelText('M-Pesa confirmation SMS'), {
    target: { value: text },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Attach supporting SMS' }),
  );
  await screen.findByText('Supporting SMS attached.');
  expect(await screen.findByText(text)).toBeInTheDocument();
  expect(mocks.post).toHaveBeenCalledWith(
    '/finance/daraja-sandbox/fixture/sms',
    { text },
  );
});
