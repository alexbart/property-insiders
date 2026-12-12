import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PortfolioDashboard } from '@/features/portfolio/PortfolioDashboard';
import { PortfolioPage } from '@/features/portfolio/PortfolioPage';

const mock = vi.hoisted(() => ({
  get: vi.fn(),
  role: 'ADMIN',
  permission: vi.fn(),
}));
vi.mock('@/lib/api', () => ({ apiClient: { get: mock.get } }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({
    hasRole: (role: string) => role === mock.role,
    hasPermission: mock.permission,
  }),
}));

const date = '2026-11-30';
const page = {
  rows: [
    {
      id: 'prop',
      reference: 'P-1',
      name: 'Court',
      contractual: 0,
      occupancy_rate: null,
    },
  ],
  columns: ['reference', 'name', 'contractual', 'occupancy_rate'],
  total: 2,
  page: 1,
  limit: 1,
  businessDate: date,
};
const summary = {
  role: 'ADMIN',
  businessDate: date,
  metrics: {
    units: 0,
    occupancy_rate: null,
    contractual_rent: '0.00',
    available_asking_rent: '0.00',
    legacy_occupied: 0,
  },
  classifications: [],
  expiryBuckets: { days_0_7: 0 },
  recentActivity: [],
};

function show(element: React.ReactElement, path = '/dashboard', route = path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={route} element={element} />
      </Routes>
    </MemoryRouter>
  );
}

describe('Operational dashboard and portfolio', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mock.role = 'ADMIN';
    mock.permission.mockReturnValue(true);
  });

  it('shows live metrics, a null occupancy rate and report links', async () => {
    mock.get.mockResolvedValue({ data: { ...summary, recentActivity: [{
      id: 'event', action: 'LEASE_ACTIVATED', entity: 'Lease', createdAt: '2026-11-30T21:30:00Z',
    }] } });
    show(<PortfolioDashboard />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading dashboard');
    const activity = within(await screen.findByRole('region', { name: 'Recent activity' }));
    expect(activity.getByRole('columnheader', { name: 'Time (EAT)' })).toBeVisible();
    expect(activity.getByRole('cell', { name: 'Lease activated' })).toBeVisible();
    expect(
      await screen.findByRole('heading', { name: 'Monthly rental projections' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Contractual occupancy' }).parentElement
    ).toHaveTextContent('—');
    expect(
      screen.getByRole('heading', { name: 'Upcoming lease expirations' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', {
        name: 'Review leases expiring within 30 days',
      })
    ).toHaveAttribute('href', '/portfolio/lease-expiries?window=30');
  });

  it('shows manager assignment and dashboard error states', async () => {
    mock.get.mockResolvedValueOnce({
      data: { role: 'PROPERTY_MANAGER', assignmentConfigured: false },
    });
    const first = show(<PortfolioDashboard />);
    expect(
      await screen.findByText(/No property assignments/)
    ).toBeInTheDocument();
    first.unmount();
    mock.get.mockRejectedValueOnce(new Error('Example'));
    show(<PortfolioDashboard />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load'
    );
  });

  it('shows each linked tenancy and hides staff reporting', async () => {
    mock.role = 'TENANT';
    const tenancy = {
      id: 'one',
      reference: 'LSE-1',
      leaseType: 'PERIODIC',
      status: 'ACTIVE',
      startDate: date,
      endDate: null,
      monthlyRent: '10000.05',
      depositAmount: '0.00',
      rentDueDay: 31,
      unit: {
        reference: 'A-1', property: { name: 'Court' }, building: null,
        powerMeterNumber: '000-PWR-123', waterMeterNumber: 'WM-456',
      },
    };
    mock.get.mockResolvedValue({
      data: {
        role: 'TENANT',
        tenancies: [tenancy, {
          ...tenancy, id: 'two', reference: 'LSE-2',
          unit: { ...tenancy.unit, powerMeterNumber: null, waterMeterNumber: null },
        }],
        total: 2,
        page: 1,
        limit: 20,
        businessDate: date,
      },
    });
    show(<PortfolioDashboard />);
    expect(
      await screen.findByRole('link', { name: 'LSE-1' })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'LSE-2' })).toBeInTheDocument();
    const utilities = within(screen.getByRole('region', { name: 'Utility summary for LSE-1' }));
    expect(utilities.getByText('WM-456')).toBeVisible();
    expect(utilities.getByText('000-PWR-123')).toHaveTextContent('Reference only');
    expect(within(screen.getByRole('region', { name: 'Utility summary for LSE-2' })).getAllByText('Not recorded')).toHaveLength(2);
    expect(
      screen.queryByRole('link', { name: 'Portfolio reports' })
    ).not.toBeInTheDocument();
  });

  it('shows the landlord’s own projection and authorised property rows', async () => {
    mock.role = 'LANDLORD';
    mock.get.mockImplementation(async (url: string) => ({
      data:
        url === '/me/portfolio'
          ? {
              properties: page,
              ownership: {
                ...page,
                rows: [
                  {
                    id: 'p',
                    reference: 'P-1',
                    percentage: '60.00',
                    projected_share: '6000.03',
                  },
                ],
                columns: ['reference', 'percentage', 'projected_share'],
              },
            }
          : {
              ...summary,
              role: 'LANDLORD',
              metrics: { properties: 1, projected_share: '6000.03' },
            },
    }));
    show(<PortfolioDashboard />);
    expect(
      await screen.findByRole('heading', { name: 'My portfolio' })
    ).toBeInTheDocument();
    expect(await screen.findByText('60.00')).toBeInTheDocument();
    expect(screen.getAllByText('KES 6,000.03')).toHaveLength(2);
  });

  it('sends report filters, paginates and exports the current query', async () => {
    const create = vi.fn(() => 'blob:report');
    const revoke = vi.fn();
    vi.stubGlobal(
      'URL',
      Object.assign(class extends URL {}, {
        createObjectURL: create,
        revokeObjectURL: revoke,
      })
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    try {
      mock.get.mockImplementation(
        async (url: string, config?: { params?: Record<string, string> }) => {
          if (url === '/portfolio/options')
            return {
              data: {
                properties: [{ id: 'prop', name: 'Court' }],
                landlords: [],
                buildings: [],
              },
            };
          if (url.includes('/exports/'))
            return {
              data: new Blob(['reference\r\nP-1'], { type: 'text/csv' }),
            };
          return { data: { ...page, page: Number(config?.params?.page ?? 1) } };
        }
      );
      show(<PortfolioPage />, '/portfolio/occupancy', '/portfolio/:reportType');
      const option = await screen.findByRole('option', { name: 'Court' });
      expect(option).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Property'), {
        target: { value: 'prop' },
      });
      fireEvent.change(screen.getByLabelText('Search report'), {
        target: { value: 'Court' },
      });
      fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
      expect(await screen.findByText('Page 2 of 2')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
      await waitFor(() =>
        expect(mock.get).toHaveBeenCalledWith('/portfolio/exports/occupancy', {
          params: { propertyId: 'prop', search: 'Court', page: '2' },
          responseType: 'blob',
        })
      );
      await waitFor(() => expect(click).toHaveBeenCalled());
      expect(revoke).toHaveBeenCalledWith('blob:report');
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  }, 15000);
});
