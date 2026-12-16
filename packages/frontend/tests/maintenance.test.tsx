import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { MaintenancePage } from '@/features/maintenance/MaintenancePage';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  allowed: false,
}));
vi.mock('@/lib/api', () => ({
  apiClient: { get: mocks.get, post: mocks.post },
}));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasPermission: () => mocks.allowed }),
}));

const item = {
  id: 'case-1',
  leaseId: 'lease-1',
  title: 'Water leak',
  description: 'The tap is leaking',
  status: 'SUBMITTED',
  revision: 0,
  category: 'PLUMBING',
  priority: 'NORMAL',
  propertyId: 'p-1',
  unitId: 'u-1',
};

const propertyPage = {
  properties: [{ id: 'p-1', name: 'Test Court', reference: 'PROP-001' }],
  total: 1,
  page: 1,
  limit: 100,
};

beforeEach(() => {
  mocks.get.mockReset();
  mocks.post.mockReset();
  mocks.allowed = false;
  mocks.get.mockImplementation((path: string) =>
    Promise.resolve({
      data: path.startsWith('/properties?') ? propertyPage
        : path.endsWith('/eligible-tenancies')
        ? { items: [] }
        : path.endsWith('/history')
          ? {
              items: [
                {
                  revision: 0,
                  status: 'SUBMITTED',
                  reason: null,
                  createdAt: '2026-12-01T00:00:00Z',
                },
              ],
              nextRevision: null,
            }
          : path.endsWith('/requests')
            ? { items: [item], nextCursor: null }
            : item,
    }),
  );
});

it('opens a tenant notification link and hides submission and cancellation for former tenants', async () => {
  render(<MemoryRouter initialEntries={['/my-maintenance?open=case-1']}><MaintenancePage /></MemoryRouter>);
  expect(
    await screen.findByText(
      'No verified tenancy is available for a new request.',
    ),
  ).toBeInTheDocument();
  expect(
    await screen.findByRole('heading', { name: 'Status history' }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: /submit request|apply action/i }),
  ).not.toBeInTheDocument();
});

it('exposes the revision-controlled triage action only with permission', async () => {
  mocks.allowed = true;
  mocks.post.mockResolvedValue({ data: item });
  render(<MemoryRouter><MaintenancePage staff /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Water leak' }));
  fireEvent.change(await screen.findByLabelText('Priority'), {
    target: { value: 'URGENT' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply action' }));
  expect(await screen.findByText('Request updated.')).toBeInTheDocument();
  expect(mocks.post).toHaveBeenCalledWith(
    '/admin/maintenance/requests/case-1/review',
    { expectedRevision: 0, category: 'PLUMBING', priority: 'URGENT' },
  );
});

it('sends a separate public rejection message and internal staff reason', async () => {
  mocks.allowed = true;
  const underReview = { ...item, status: 'UNDER_REVIEW', revision: 1 };
  mocks.get.mockImplementation((path: string) =>
    Promise.resolve({
      data: path.startsWith('/properties?') ? propertyPage
        : path.endsWith('/history')
        ? { items: [], nextRevision: null }
        : path.endsWith('/requests')
          ? { items: [underReview], nextCursor: null }
          : underReview,
    }),
  );
  mocks.post.mockResolvedValue({ data: underReview });
  render(<MemoryRouter><MaintenancePage staff /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Water leak' }));
  fireEvent.change(await screen.findByLabelText('Action'), {
    target: { value: 'reject' },
  });
  fireEvent.change(screen.getByLabelText('Internal staff reason (optional)'), {
    target: { value: 'Internal contractor note' },
  });
  fireEvent.change(
    screen.getByLabelText(/Tenant-facing rejection explanation/),
    { target: { value: 'The request was outside the service scope.' } },
  );
  fireEvent.click(screen.getByRole('button', { name: 'Apply action' }));
  expect(await screen.findByText('Request updated.')).toBeInTheDocument();
  expect(mocks.post).toHaveBeenCalledWith(
    '/admin/maintenance/requests/case-1/reject',
    {
      expectedRevision: 1,
      reason: 'Internal contractor note',
      tenantMessage: 'The request was outside the service scope.',
    },
  );
});

it('lists property names from every lookup page and filters requests by the selected ID', async () => {
  const defaultGet = mocks.get.getMockImplementation()!;
  mocks.get.mockImplementation((path: string, config?: unknown) => {
    if (path === '/properties?page=1&limit=100') {
      return Promise.resolve({ data: { ...propertyPage, total: 101 } });
    }
    if (path === '/properties?page=2&limit=100') {
      return Promise.resolve({
        data: {
          ...propertyPage,
          properties: [{ id: 'p-101', name: 'Second Court', reference: 'PROP-101' }],
          page: 2,
          total: 101,
        },
      });
    }
    return defaultGet(path, config);
  });
  render(<MemoryRouter><MaintenancePage staff /></MemoryRouter>);
  await screen.findByRole('option', { name: 'Second Court (PROP-101)' });
  expect(screen.getByRole('option', { name: 'Test Court (PROP-001)' })).toBeInTheDocument();
  expect(screen.getByRole('table')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox', { name: 'Property' }), { target: { value: 'p-101' } });
  await waitFor(() => expect(mocks.get).toHaveBeenCalledWith(
    '/admin/maintenance/requests',
    { params: { propertyId: 'p-101' } },
  ));
});
