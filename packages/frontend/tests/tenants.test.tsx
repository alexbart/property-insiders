import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TenantsPage } from '@/features/tenants/components/TenantsPage';
import { TenantCreatePage } from '@/features/tenants/components/TenantCreatePage';
import { TenantDetailPage } from '@/features/tenants/components/TenantDetailPage';
import { TenantEditPage } from '@/features/tenants/components/TenantEditPage';
import { OwnTenantPage } from '@/features/tenants/components/OwnTenantPage';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  mine: vi.fn(),
  history: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  updateStatus: vi.fn(),
  linkAccount: vi.fn(),
}));
vi.mock('@/features/tenants/api', () => ({ tenantsApi: api }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasPermission: () => false, hasRole: () => true }),
}));
vi.mock('@/features/users/api', () => ({
  listUsers: async () => ({
    users: [{ id: 'user-1', email: 'portal@example.test' }],
  }),
}));
vi.mock('@/lib/dialog', () => ({ confirmDialog: async () => true }));

const tenant = {
  id: 'tenant-1',
  reference: 'TEN-2026-0001',
  firstName: 'Example',
  lastName: 'Tenant',
  middleName: null,
  email: null,
  phoneNumber: '+254700000000',
  status: 'ACTIVE',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  identificationNumber: 'PRIVATE-ID',
  identificationCountry: 'KE',
  identificationType: 'PASSPORT',
  userId: null,
};

function show(
  page: React.ReactElement,
  path = '/tenants/:id',
  url = '/tenants/tenant-1'
) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path={path} element={page} />
        <Route path="/done" element={<p>Done</p>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('Tenant screens', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.get.mockResolvedValue(tenant);
    api.history.mockResolvedValue([]);
    api.create.mockResolvedValue(tenant);
    api.update.mockResolvedValue(tenant);
    api.updateStatus.mockResolvedValue({ ...tenant, status: 'INACTIVE' });
    api.linkAccount.mockResolvedValue({ ...tenant, userId: 'user-1' });
  });

  it('registers a tenant without asking for a portal account', async () => {
    show(<TenantCreatePage />, '/tenants/create', '/tenants/create');
    fireEvent.change(screen.getByPlaceholderText('First name'), {
      target: { value: 'Example' },
    });
    fireEvent.change(screen.getByPlaceholderText('Last name'), {
      target: { value: 'Tenant' },
    });
    fireEvent.change(screen.getAllByPlaceholderText('+254 7XX XXX XXX')[0]!, {
      target: { value: '0700000000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Tenant' }));
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith(
        expect.objectContaining({
          firstName: 'Example',
          lastName: 'Tenant',
          phoneNumber: '0700000000',
        })
      )
    );
    expect(api.create.mock.calls[0]?.[0]).not.toHaveProperty('userId');
  });

  it('loads, searches and shows an empty tenant directory', async () => {
    api.list
      .mockResolvedValueOnce({ tenants: [tenant], total: 1 })
      .mockResolvedValue({ tenants: [], total: 0 });
    show(<TenantsPage />, '/tenants', '/tenants');
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(await screen.findByText(tenant.reference)).toBeInTheDocument();
    expect(
      screen.queryByText(tenant.identificationNumber)
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search tenants...'), {
      target: { value: 'Other' },
    });
    expect(await screen.findByText('No tenants found')).toBeInTheDocument();
  });

  it('shows errors loading the directory', async () => {
    api.list.mockRejectedValueOnce(new Error('offline'));
    show(<TenantsPage />, '/tenants', '/tenants');
    expect(
      await screen.findByText('Failed to load tenants')
    ).toBeInTheDocument();
  });

  it('edits the profile and submits through the tenant endpoint', async () => {
    show(<TenantEditPage />, '/tenants/:id/edit', '/tenants/tenant-1/edit');
    const input = await screen.findByPlaceholderText('Occupation');
    fireEvent.change(input, { target: { value: 'Surveyor' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith(
        tenant.id,
        expect.objectContaining({ occupation: 'Surveyor' })
      )
    );
  });

  it('changes status from the admin profile', async () => {
    show(<TenantDetailPage />);
    expect(
      await screen.findByText(tenant.identificationNumber)
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Status'), {
      target: { value: 'INACTIVE' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    await waitFor(() =>
      expect(api.updateStatus).toHaveBeenCalledWith(tenant.id, {
        status: 'INACTIVE',
      })
    );
  }, 15000);

  it('links an existing active account from the admin profile', async () => {
    show(<TenantDetailPage />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Link Account' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Search users' }));
    await screen.findByRole('option', { name: 'portal@example.test' });
    fireEvent.change(screen.getByLabelText('User account'), {
      target: { value: 'user-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm link' }));
    await waitFor(() =>
      expect(api.linkAccount).toHaveBeenCalledWith(tenant.id, {
        userId: 'user-1',
      })
    );
  }, 15000);

  it('limits the self-service profile to ordinary contact fields', async () => {
    api.mine.mockResolvedValue(tenant);
    show(<OwnTenantPage />, '/tenants/me', '/tenants/me');
    expect(await screen.findByText(tenant.reference)).toBeInTheDocument();
    expect(
      screen.queryByText(tenant.identificationNumber)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Link Account' })
    ).not.toBeInTheDocument();
  });
});
