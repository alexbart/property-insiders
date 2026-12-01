import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { OperationalDashboardPage } from '@/features/operational-dashboard/OperationalDashboardPage';

const mock = vi.hoisted(() => ({ get: vi.fn(), role: 'CARETAKER' }));
vi.mock('@/lib/api', () => ({ apiClient: { get: mock.get } }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasRole: (role: string) => mock.role === role }),
}));
const endpoint = '/operations/dashboard';
const asOf = '2026-12-01T15:00:00.000Z';
const item = {
  id: 'order-id',
  propertyId: 'property-a',
  status: 'SCHEDULED',
  sortAt: asOf,
  dueAt: asOf,
  reviewSince: null,
};
const page = {
  items: [item],
  total: 1,
  nextCursor: null,
  byStatus: { SCHEDULED: 1 },
};
const draw = () =>
  render(
    <MemoryRouter>
      <OperationalDashboardPage />
    </MemoryRouter>,
  );
beforeEach(() => {
  mock.get.mockReset();
  mock.role = 'CARETAKER';
});
it('renders an assigned-work snapshot and requests a separately authorised queue', async () => {
  mock.get.mockResolvedValue({
    data: { asOf, panels: { work: { workload: page } } },
  });
  draw();
  expect(
    screen.getByRole('heading', { name: 'My assigned operations' }),
  ).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(
    'Loading operational overview',
  );
  fireEvent.click(
    await screen.findByRole('button', {
      name: 'View Active work-order workload',
    }),
  );
  expect(
    await screen.findByRole('link', { name: /Open Work orders record/ }),
  ).toHaveAttribute('href', '/work-orders?open=order-id');
  expect(mock.get).toHaveBeenCalledWith(endpoint + '/queues/workload', {
    params: { propertyId: undefined, cursor: undefined },
  });
  expect(
    screen.queryByRole('region', { name: 'Maintenance' }),
  ).not.toBeInTheDocument();
});
it('shows distinct empty and error states and refreshes after a failure', async () => {
  mock.get
    .mockRejectedValueOnce(new Error('Network issue'))
    .mockResolvedValue({ data: { asOf, panels: {} } });
  draw();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The operational dashboard could not be loaded',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(
    await screen.findByText(
      'No operational panels are available for your assignments.',
    ),
  ).toBeInTheDocument();
});
