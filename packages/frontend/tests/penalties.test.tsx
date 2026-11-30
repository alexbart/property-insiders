import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { PenaltyManagementPage } from '@/features/finance/PenaltyManagementPage';

const mock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiClient: mock }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasPermission: () => true }),
}));

const base = '/finance/penalties/charges';
const preview = {
  rentChargeId: 'charge-1',
  tenantName: 'Example tenant',
  leaseReference: 'LS-001',
  dueDate: '2026-10-01',
  graceEnd: '2026-10-31',
  accrualDate: '2026-11-01',
  recordedThrough: '2026-11-01T20:59:59.999Z',
  rate: '0.03',
  principal: '60.00',
  roundedDailyAssessment: '1.80',
  originalRent: '100.00',
  grossAssessed: '99.00',
  capHeadroom: '1.00',
  proposedPenalty: '1.00',
  status: 'ELIGIBLE',
  warnings: [],
  policyVersion: 'simple-daily-gross-cap-v1',
  fingerprint: 'fixture-fingerprint',
};

beforeEach(() => vi.resetAllMocks());

async function showPreview(postingEnabled: boolean) {
  mock.get.mockImplementation((path: string) =>
    Promise.resolve({
      data: path.endsWith('/preview')
        ? { ...preview, postingEnabled }
        : path.endsWith('/history')
          ? { rows: [], hasMore: false }
          : {
              rows: [
                {
                  id: 'charge-1',
                  reference: 'RCH-001',
                  dueDate: preview.dueDate,
                  lease: { tenant: { reference: 'TEN-1' } },
                },
              ],
              hasMore: false,
            },
    }),
  );
  render(<PenaltyManagementPage />, { wrapper: MemoryRouter });
  await screen.findByRole('option', { name: /RCH-001/ });
  fireEvent.change(screen.getByLabelText('Posted rent charge'), {
    target: { value: 'charge-1' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Calculate preview' }));
  return screen.findByRole('heading', { name: /Example tenant/ });
}

it('shows cap and history while production posting is disabled', async () => {
  await showPreview(false);
  expect(screen.getByText('Remaining cap')).toBeInTheDocument();
  expect(
    screen.getByText('Penalty posting is disabled in this deployment.'),
  ).toBeInTheDocument();
  expect(
    screen.getByText('No assessments posted for this charge.'),
  ).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Post assessment' })).toBeNull();
  expect(mock.post).not.toHaveBeenCalled();
});

it('requires explicit confirmation and posts only the fingerprint and day', async () => {
  mock.post.mockResolvedValue({
    data: { assessment: { id: 'p1', reference: 'PEN-001', amount: '1.00' } },
  });
  await showPreview(true);
  const action = screen.getByRole('button', { name: 'Post assessment' });
  expect(action).toBeDisabled();
  fireEvent.click(
    screen.getByRole('checkbox', { name: 'Confirm this assessment' }),
  );
  fireEvent.click(action);
  expect(
    await screen.findByText(/Assessment PEN-001 posted for KES 1.00/),
  ).toBeInTheDocument();
  expect(mock.post).toHaveBeenCalledWith(
    base + '/charge-1/assessments',
    {
      accrualDate: preview.accrualDate,
      fingerprint: preview.fingerprint,
      confirmed: true,
    },
    { headers: { 'Idempotency-Key': expect.any(String) } },
  );
});
