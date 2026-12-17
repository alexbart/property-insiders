import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RentCollectionsPage } from '@/features/finance/RentCollectionsPage';
import { WorkflowNotifications } from '@/components/sidebar/WorkflowNotifications';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  role: vi.fn(),
  permission: vi.fn(),
}));
vi.mock('@/lib/api', () => ({
  apiClient: { get: mocks.get, post: mocks.post },
}));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({
    hasPermission: mocks.permission,
    hasRole: mocks.role,
    user: { id: 'staff' },
  }),
}));
vi.mock('@/features/finance/rent-collections-config', () => ({
  rentCollectionsEnabled: true,
  rentCollectionsPath: '/rent-collections',
  myFollowUpsPath: '/my-rent-follow-ups',
}));
vi.mock('@/features/water-meters/WaterMetersPage', () => ({
  showWaterReviewLinks: false,
}));

const baseRow = {
  chargeId: 'charge-one',
  reference: 'RCH-2026-1',
  leaseId: 'lease-one',
  leaseReference: 'LEASE-1',
  tenantName: 'Tenant One',
  property: 'Court One',
  propertyId: 'property',
  unitReference: 'A1',
  periodStart: '2026-12-01',
  dueDate: '2026-12-01',
  billed: '1000.00',
  allocated: '300.00',
  outstanding: '700.00',
  status: 'PARTIAL',
  overdue: true,
  task: null,
  pendingPayment: true,
  contactPhone: null,
};

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

it('previews an overdue batch, excludes paid charges, and refreshes after assignment', async () => {
  mocks.role.mockImplementation((name) => name === 'ADMIN');
  mocks.permission.mockImplementation((name) =>
    ['rent-collections:read', 'rent-follow-up:assign'].includes(name),
  );
  mocks.get.mockImplementation((path: string) =>
    Promise.resolve({
      data: path.endsWith('/assignees')
        ? {
            rows: [
              {
                id: 'employee',
                fullName: 'Employee One',
                email: 'employee@example.test',
              },
            ],
          }
        : {
            businessDate: '2026-12-14',
            total: 2,
            properties: [{ id: 'property', name: 'Court One' }],
            rows: [
              baseRow,
              {
                ...baseRow,
                chargeId: 'charge-two',
                reference: 'RCH-2026-2',
                tenantName: 'Tenant Two',
                status: 'PAID',
                overdue: false,
                outstanding: '0.00',
                pendingPayment: false,
              },
            ],
          },
    }),
  );
  mocks.post.mockResolvedValue({ data: { assigned: 1, alreadyAssigned: 0 } });
  render(
    <MemoryRouter initialEntries={['/rent-collections?month=2026-12']}>
      <RentCollectionsPage />
    </MemoryRouter>,
  );

  fireEvent.click(
    await screen.findByLabelText('Select all eligible charges on this page'),
  );
  expect(screen.queryByLabelText('Select RCH-2026-2')).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole('button', { name: 'Review assignment (1)' }),
  );
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/Tenant One/)).toBeInTheDocument();
  expect(
    within(dialog).getByText(/payment awaiting verification/),
  ).toBeInTheDocument();
  await within(dialog).findByRole('option', { name: /Employee One/ });
  fireEvent.change(within(dialog).getByLabelText('Employee'), {
    target: { value: 'employee' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Assign batch' }));

  await screen.findByText('1 assigned.');
  expect(mocks.post).toHaveBeenCalledWith(
    '/rent-collections/follow-ups/batch',
    {
      assigneeId: 'employee',
      chargeIds: ['charge-one'],
      deadline: '2026-12-14',
    },
  );
  await waitFor(() =>
    expect(
      mocks.get.mock.calls.filter(([path]) => path === '/rent-collections'),
    ).toHaveLength(2),
  );
});

it('deep-links from the bell to assigned cases for an employee', async () => {
  mocks.role.mockImplementation((name) => name === 'AGENT');
  mocks.permission.mockImplementation((name) => name === 'rent-follow-up:own');
  mocks.get.mockResolvedValue({
    data: {
      month: '2026-12',
      assigned: 2,
      outstanding: 0,
      overdue: 0,
      recent: 0,
    },
  });
  render(
    <MemoryRouter>
      <WorkflowNotifications open setOpen={() => {}} />
    </MemoryRouter>,
  );

  expect(
    await screen.findByRole('link', { name: 'Assigned rent follow-ups (2)' }),
  ).toHaveAttribute('href', '/my-rent-follow-ups');
  expect(mocks.get).toHaveBeenCalledWith('/rent-collections/notifications');
  expect(
    screen.queryByText(/Rent charges outstanding/),
  ).not.toBeInTheDocument();
});
