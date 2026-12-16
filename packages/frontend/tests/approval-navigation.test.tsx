import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { Header } from '../src/components/sidebar/Header';
import { DashboardPage } from '../src/features/dashboard/DashboardPage';

const mocks = vi.hoisted(() => ({ get: vi.fn(), role: 'ADMIN' }));
vi.mock('../src/lib/api', () => ({ apiClient: { get: mocks.get } }));
vi.mock('../src/features/auth/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user', email: 'test@example.test', roles: [mocks.role] },
    hasRole: (role: string) => role === mocks.role,
    hasPermission: (permission: string) =>
      (mocks.role === 'ADMIN' && permission === 'system:admin') ||
      (mocks.role === 'TENANT' && permission === 'maintenance:own') ||
      (mocks.role === 'OPERATIONS_OFFICER' &&
        permission === 'officer-approval:request'),
  }),
}));
vi.mock('../src/features/officer-scope/OfficerScopePages', () => ({
  AssignedPropertiesPage: () => <h1>Assigned Properties</h1>,
}));

it('shows the dashboard shortcut only to users with approval access', () => {
  for (const role of ['ADMIN', 'OPERATIONS_OFFICER', 'LANDLORD']) {
    mocks.role = role;
    const view = render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    const link = screen.queryByRole('link', { name: 'Approvals' });
    if (role === 'LANDLORD') expect(link).not.toBeInTheDocument();
    else expect(link).toHaveAttribute('href', '/approvals');
    view.unmount();
  }
});

it('loads the administrator pending count and refreshes it after a decision', async () => {
  mocks.role = 'ADMIN';
  mocks.get.mockImplementation((path: string) => Promise.resolve({ data: path === '/water-meters/notifications'
    ? { pending: [{ id: 'reading-1', propertyId: 'property-1', unitId: 'unit-1' }], approved: [] }
    : { count: 3 } }));
  render(
    <MemoryRouter>
      <Header
        darkTheme={false}
        onMenuClick={() => {}}
        onToggleTheme={() => {}}
      />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
  expect(
    await screen.findByRole('link', { name: 'Pending approvals (3)' }),
  ).toHaveAttribute('href', '/approvals');
  expect(await screen.findByRole('link', { name: 'Water reading awaiting review' }))
    .toHaveAttribute('href', '/water-meters/property-1?unit=unit-1&reading=reading-1');
  mocks.get.mockImplementation((path: string) => Promise.resolve({ data: path === '/water-meters/notifications'
    ? { pending: [], approved: [{ id: 'reading-2', propertyId: 'property-1', unitId: 'unit-1' }] }
    : { count: 0 } }));
  fireEvent(window, new Event('approval-inbox-changed'));
  await waitFor(() =>
    expect(screen.queryByRole('link', { name: 'Water reading awaiting review' })).not.toBeInTheDocument(),
  );
  expect(await screen.findByRole('link', { name: 'Water reading approved' })).toBeVisible();
});

it('keeps a slow tenant deposit alert loading, exposes failure, and retries without hiding other alerts', async () => {
  mocks.role = 'TENANT';
  let finishDeposit!: () => void;
  let failDeposit!: () => void;
  mocks.get.mockReset().mockImplementation((path: string) => {
    if (path === '/tenant/maintenance/notifications')
      return Promise.resolve({ data: { approved: ['request-1'], dispatched: ['request-1'] } });
    if (path === '/tenant/notices/status-summary') return Promise.resolve({ data: { counts: {} } });
    if (path === '/agreements/status')
      return Promise.resolve({ data: { pending: true } });
    if (path === '/deposit-deductions/notifications')
      return new Promise((resolve, reject) => {
        finishDeposit = () => resolve({ data: { count: 1 } });
        failDeposit = () => reject(new Error('Gateway timeout'));
      });
    throw new Error('Unexpected notification source: ' + path);
  });
  render(
    <MemoryRouter>
      <Header
        darkTheme={false}
        onMenuClick={() => {}}
        onToggleTheme={() => {}}
      />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
  expect(
    await screen.findByRole('link', {
      name: 'Agreement acknowledgement required',
    }),
  ).toHaveAttribute('href', '/agreements');
  expect(screen.getByText('Loading notifications…')).toBeVisible();
  expect(screen.queryByText('No new notifications')).not.toBeInTheDocument();
  failDeposit();
  expect(
    await screen.findByText('Deposit statements unavailable'),
  ).toBeVisible();
  expect(
    screen.getByRole('link', { name: 'Agreement acknowledgement required' }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Retry notifications' }));
  finishDeposit();
  expect(
    await screen.findByRole('link', {
      name: 'Deposit statements awaiting acknowledgement (1)',
    }),
  ).toHaveAttribute('href', '/deposit-deductions');
  expect(await screen.findByRole('link', { name: 'Maintenance request approved' }))
    .toHaveAttribute('href', '/my-maintenance?open=request-1');
  expect(await screen.findByRole('link', { name: 'Maintenance contractor dispatched' }))
    .toHaveAttribute('href', '/my-maintenance?open=request-1');
  expect(screen.getByLabelText('4 pending notifications')).toBeVisible();

  mocks.get.mockImplementation((path: string) =>
    Promise.resolve({
      data: path === '/agreements/status' ? { pending: false }
        : path === '/tenant/maintenance/notifications' ? { approved: [], dispatched: [] }
        : path === '/tenant/notices/status-summary' ? { counts: {} } : { count: 0 },
    }),
  );
  fireEvent(window, new Event('workflow-notifications-changed'));
  expect(await screen.findByText('No new notifications')).toBeVisible();
});
