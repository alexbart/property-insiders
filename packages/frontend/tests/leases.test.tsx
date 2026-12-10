import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LeasesPage } from '@/features/leases/LeasesPage';
import { LeaseCreatePage, LeaseRenewalPage } from '@/features/leases/LeaseForm';
import { LeaseDetailPage } from '@/features/leases/LeaseDetailPage';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  listTenants: vi.fn(),
  hasPermission: vi.fn(),
  hasRole: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock('@/lib/api', () => ({
  apiClient: { get: mocks.get, post: mocks.post },
}));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({
    hasPermission: mocks.hasPermission,
    hasRole: mocks.hasRole,
  }),
}));
vi.mock('@/lib/dialog', () => ({ confirmDialog: mocks.confirm }));
vi.mock('@/features/tenants/api', () => ({
  tenantsApi: { list: mocks.listTenants },
}));
vi.mock('@/features/properties/api', () => ({
  listProperties: async () => ({
    properties: [{ id: 'property', name: 'Example Court', status: 'ACTIVE' }],
    total: 1,
  }),
}));
vi.mock('@/features/buildings/api', () => ({
  buildingsApi: {
    list: async () => ({
      buildings: [{ id: 'building', name: 'Block A', status: 'ACTIVE' }],
      total: 1,
    }),
  },
}));
vi.mock('@/features/units/api', () => ({
  unitsApi: {
    listByProperty: async () => ({
      units: [
        {
          id: 'unit',
          buildingId: 'building',
          reference: 'A101',
          status: 'AVAILABLE',
          monthlyRent: '25000.00',
        },
      ],
      total: 1,
    }),
  },
}));

const tenant = {
  id: 'tenant',
  reference: 'TEN-2026-0001',
  firstName: 'Example',
  lastName: 'Tenant',
  email: 'tenant@example.test',
};
const lease = {
  id: 'lease',
  reference: 'LSE-2026-0001',
  tenant,
  tenantId: 'tenant',
  unitId: 'unit',
  status: 'ACTIVE',
  unit: {
    id: 'unit',
    reference: 'A101',
    status: 'OCCUPIED',
    property: { id: 'property', name: 'Example Court' },
    building: { id: 'building', name: 'Block A' },
  },
  leaseType: 'FIXED_TERM',
  startDate: '2026-11-29',
  endDate: '2027-11-28',
  depositAmount: '0.00',
  monthlyRent: '25000.00',
  rentDueDay: 31,
  previousLeaseId: null,
  actualEndDate: null,
};
function show(page: React.ReactElement, path: string, url = path) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path={path} element={page} />
        {path !== '/leases/:id' && (
          <Route path="/leases/:id" element={<p>Saved lease</p>} />
        )}
      </Routes>
    </MemoryRouter>
  );
}
const input = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const button = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const httpConflict = {
  isAxiosError: true,
  response: { data: { error: { message: 'This unit is already booked' } } },
};

describe('Lease screens', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.hasPermission.mockReturnValue(true);
    mocks.hasRole.mockReturnValue(true);
    mocks.confirm.mockResolvedValue(true);
    mocks.listTenants.mockResolvedValue({ tenants: [tenant] });
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/leases')
        return { data: { leases: [lease], total: 1, page: 1, limit: 20 } };
      if (path === '/leases/availability')
        return { data: { available: true, reason: null } };
      return { data: lease };
    });
    mocks.post.mockResolvedValue({ data: lease });
  });

  it('keeps a cancelled lease reference as one click target and opens its details', async () => {
    const cancelled = { ...lease, reference: 'LSE-2026-0003', status: 'CANCELLED' };
    mocks.get.mockResolvedValue({ data: { leases: [cancelled], total: 1, limit: 20 } });
    show(<LeasesPage />, '/leases');

    const reference = await screen.findByRole('link', { name: cancelled.reference });
    expect(reference).toHaveClass('inline-block', 'whitespace-nowrap');
    expect(reference).toHaveAttribute('href', '/leases/lease');
    fireEvent.click(reference);
    expect(await screen.findByText('Saved lease')).toBeInTheDocument();
  });

  it('shows scoped lease rows and hides mutation controls from a read-only user', async () => {
    mocks.hasRole.mockReturnValue(false);
    show(<LeasesPage />, '/leases');
    expect(screen.getByRole('status')).toHaveTextContent('Loading leases');
    expect(
      await screen.findByRole('link', { name: lease.reference })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'New lease' })
    ).not.toBeInTheDocument();
  });

  it('shows an empty directory and reports loading errors', async () => {
    mocks.get
      .mockResolvedValueOnce({
        data: { leases: [], total: 0, page: 1, limit: 20 },
      })
      .mockRejectedValueOnce(httpConflict);
    show(<LeasesPage />, '/leases');
    expect(await screen.findByText('No leases found.')).toBeInTheDocument();
    input('Search leases', 'another lease');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This unit is already booked'
    );
  });

  async function fillDraft() {
    show(<LeaseCreatePage />, '/leases/create');
    await screen.findByRole('option', { name: /Example Tenant/ });
    input('Tenant', 'tenant');
    button('Next');
    await screen.findByRole('option', { name: 'Example Court' });
    input('Property', 'property');
    await screen.findByRole('option', { name: 'Block A' });
    input('Building (optional)', 'building');
    await screen.findByRole('option', { name: 'A101 · AVAILABLE' });
    input('Unit', 'unit');
    button('Next');
    expect(screen.getByLabelText('Monthly rent (KES)')).toHaveValue(25000);
    input('Lease type', 'FIXED_TERM');
    expect(screen.getByLabelText('End date')).toBeRequired();
    input('Start date', lease.startDate);
    input('End date', lease.endDate);
    button('Review lease');
    await screen.findByRole('heading', { name: 'Review lease' });
  }

  it('checks dated availability and saves a draft for the selected tenant and unit', async () => {
    await fillDraft();
    expect(mocks.get).toHaveBeenCalledWith('/leases/availability', {
      params: expect.objectContaining({
        unitId: 'unit',
        startDate: lease.startDate,
        endDate: lease.endDate,
      }),
    });
    button('Save Draft');
    expect(await screen.findByText('Saved lease')).toBeInTheDocument();
    expect(mocks.post).toHaveBeenCalledWith(
      '/leases',
      expect.objectContaining({
        tenantId: 'tenant',
        unitId: 'unit',
        monthlyRent: '25000.00',
      })
    );
  }, 15000);

  it('keeps the draft accessible when activation returns a booking conflict', async () => {
    await fillDraft();
    mocks.post
      .mockResolvedValueOnce({ data: lease })
      .mockRejectedValueOnce(httpConflict);
    button('Activate or schedule');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This unit is already booked'
    );
    expect(
      screen.getByRole('link', { name: 'Open saved draft' })
    ).toBeInTheDocument();
    expect(mocks.post).toHaveBeenCalledWith('/leases/lease/activate', {});
  }, 15000);

  it('creates a renewal draft with its own contractual dates', async () => {
    show(<LeaseRenewalPage />, '/leases/:id/renew', '/leases/lease/renew');
    await screen.findByRole('heading', { name: 'Renew lease' });
    input('Start date', '2027-11-29');
    input('End date', '2028-11-28');
    button('Review lease');
    await screen.findByRole('heading', { name: 'Review lease' });
    button('Save Draft');
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith(
        '/leases/lease/renew',
        expect.objectContaining({
          startDate: '2027-11-29',
          endDate: '2028-11-28',
        })
      )
    );
  }, 15000);

  it('shows financial terms and confirms termination before sending it', async () => {
    show(<LeaseDetailPage />, '/leases/:id', '/leases/lease');
    await screen.findByRole('heading', { name: lease.reference });
    button('Financial Terms');
    expect(screen.getByText('Rent due day')).toBeInTheDocument();
    expect(screen.getByText('31')).toBeInTheDocument();
    button('Terminate');
    input('Termination reason', 'Tenant requested closure');
    button('End lease');
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/leases/lease/terminate', {
        reason: 'Tenant requested closure',
      })
    );
    expect(mocks.confirm).toHaveBeenCalled();
  }, 15000);
});
