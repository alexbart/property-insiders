import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Building2, CalendarDays, ClipboardCheck, Gauge, Home, KeyRound, Users, Wrench } from 'lucide-react';
import { KenyaShillingIcon } from '@/components/sidebar/KenyaShillingIcon';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { RentSummary } from './RentSummary';
import { ReportTable } from './PortfolioPage';
import {
  format,
  portfolioApi,
  title,
  type Dashboard,
  type ReportData,
  type Row,
  type Tenancies,
} from './portfolio-api';

const activityTime = new Intl.DateTimeFormat('en-KE', {
  timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'short',
});

const metricIcons = {
  landlords: Users, tenants: Users, properties: Building2, buildings: Building2,
  units: Home, available: KeyRound, physical: Home, occupancy_rate: Gauge,
  active_leases: ClipboardCheck, scheduled_leases: CalendarDays, upcoming_expiries: CalendarDays,
  inspection: ClipboardCheck, maintenance: Wrench, pending_properties: ClipboardCheck,
  legacy_occupied: Home, projected_share: KenyaShillingIcon,
};

function Cards({
  metrics,
  links,
}: {
  metrics: Row;
  links: ReadonlyArray<readonly [string, string, string?]>;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {links.map(([key, label, to]) => {
        const Icon = metricIcons[key as keyof typeof metricIcons] ?? Gauge;
        const content = <>
          <div className="flex items-start justify-between gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary-50 text-primary-700">
              <Icon className="h-4 w-4" aria-hidden="true" />
            </span>
            {to && <ArrowUpRight className="h-4 w-4 text-gray-400 group-hover:text-primary-700" aria-hidden="true" />}
          </div>
          <p className="mt-3 text-sm font-medium text-gray-600">{label}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-gray-900">{format(metrics[key], key)}</p>
        </>;
        const surface = 'block h-full rounded-xl border border-gray-200 bg-white p-4 shadow-sm';
        return to ? (
          <Link key={key} to={to} aria-label={label}
            className={`group ${surface} no-underline transition-shadow hover:shadow-md focus-ring`}>
            {content}
          </Link>
        ) : <div key={key} className={surface}>{content}</div>;
      })}
    </div>
  );
}

function Quantities({
  heading,
  quantities,
}: {
  heading: string;
  quantities: Row;
}) {
  const largest = Math.max(
    1,
    ...Object.values(quantities).map((value) => Number(value ?? 0))
  );
  return (
    <Card className="p-4">
      <h2 className="mb-3 font-semibold">{heading}</h2>
      <table className="w-full text-sm">
        <thead className="sr-only">
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Count</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(quantities).map(([key, value]) => (
            <tr key={key}>
              <th scope="row" className="py-1 pr-3 text-left font-normal">
                {title(key)}
              </th>
              <td className="w-1/2 py-1">
                <div className="flex items-center justify-between gap-2">
                  <div
                    aria-hidden="true"
                    className="h-2 grow rounded bg-gray-100"
                  >
                    <div
                      className="h-full rounded bg-primary-600"
                      style={{
                        width: `${(100 * Number(value ?? 0)) / largest}%`,
                      }}
                    />
                  </div>
                  <span>{value ?? 0}</span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

export function PropertyManagerDashboardPage() {
  return (
    <Card className="p-4">
      <h2 className="font-semibold">Managed properties</h2>
      <p>
        No property assignments are configured. Portfolio totals are available
        once an authorised management scope is assigned.
      </p>
    </Card>
  );
}

export function TenantDashboardPage({ initial }: { initial: Tenancies }) {
  const [data, setData] = useState(initial);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  async function page(next: number) {
    setLoading(true);
    setError('');
    try {
      setData(await portfolioApi.tenancies(next));
    } catch {
      setError('Could not load the next page of tenancies.');
    } finally {
      setLoading(false);
    }
  }
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">My tenancies</h2>
      <Link to="/tenants/me" className="text-primary-700 underline">
        My tenant profile
      </Link>
      {error && <p role="alert">{error}</p>}
      {!data.tenancies.length && (
        <p>No current tenancies are linked to your account.</p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {data.tenancies.map((lease) => (
          <Card className="space-y-2 p-4" key={lease.id}>
            <Link
              to={`/leases/${lease.id}`}
              className="font-semibold text-primary-700 underline"
            >
              {lease.reference}
            </Link>
            <p>
              {lease.unit.property.name} ·{' '}
              {lease.unit.building?.name ?? 'Standalone unit'} ·{' '}
              {lease.unit.reference}
            </p>
            <p>
              {lease.status} · {title(lease.leaseType.toLowerCase())} ·{' '}
              {lease.startDate} to {lease.endDate ?? 'Open ended'}
            </p>
            <p>
              {format(lease.monthlyRent, 'contractual_rent')} agreed monthly
              rent · {format(lease.depositAmount, 'deposit_rent')} agreed
              deposit
            </p>
            <p>Rent due day {lease.rentDueDay}</p>
            <section className="border-t border-gray-200 pt-3" aria-label={`Utility summary for ${lease.reference}`}>
              <h3 className="font-semibold">Utility summary</h3>
              <dl className="mt-2 grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-gray-600">Water meter number</dt>
                  <dd className="break-words font-medium">{lease.unit.waterMeterNumber ?? 'Not recorded'}</dd>
                </div>
                <div>
                  <dt className="text-gray-600">Power meter number</dt>
                  <dd className="break-words font-medium">
                    {lease.unit.powerMeterNumber ?? 'Not recorded'}
                    <span className="block text-xs font-normal text-gray-600">Reference only</span>
                  </dd>
                </div>
              </dl>
            </section>
          </Card>
        ))}
      </div>
      {data.total > data.limit && (
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={loading || data.page <= 1}
            onClick={() => {
              void page(data.page - 1);
            }}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            disabled={loading || data.page * data.limit >= data.total}
            onClick={() => {
              void page(data.page + 1);
            }}
          >
            Next
          </Button>
        </div>
      )}
      <p className="text-sm text-gray-600">
        Management contact details are not configured in the portal. Lease files
        are available through your property management team.
      </p>
    </section>
  );
}

export function LandlordDashboardPage({ metrics }: { metrics: Row }) {
  const [data, setData] = useState<{
    properties: ReportData;
    ownership: ReportData;
  }>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    void portfolioApi
      .portfolio()
      .then((value) => {
        if (active) setData(value);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">My portfolio</h2>
      <Cards
        metrics={metrics}
        links={[
          ['properties', 'My properties', '/portfolio/properties'],
          ['units', 'Units', '/portfolio/occupancy'],
          ['occupancy_rate', 'Contractual occupancy', '/portfolio/occupancy'],
          [
            'projected_share',
            'Projected monthly ownership share',
            '/portfolio/ownership-projections',
          ],
          ['physical', 'Physically occupied units', '/portfolio/occupancy'],
          ['available', 'Available units', '/portfolio/occupancy'],
          [
            'upcoming_expiries',
            'Upcoming lease expiries',
            '/portfolio/lease-expiries',
          ],
        ]}
      />
      <p className="text-sm text-gray-700">
        Projected shares are gross contractual figures. They do not represent
        collected rent or balances payable.
      </p>
      {error ? (
        <p role="alert">Could not load your properties.</p>
      ) : data ? (
        <>
          <ReportTable data={data.properties} kind="properties" />
          <h3 className="font-semibold">Effective ownership shares</h3>
          <ReportTable data={data.ownership} kind="ownership-projections" />
        </>
      ) : (
        <p role="status">Loading portfolio properties…</p>
      )}
      {data && data.properties.total > data.properties.limit && (
        <Link to="/portfolio/properties" className="text-primary-700 underline">
          View all properties
        </Link>
      )}
    </section>
  );
}

function AdminDashboard({
  data,
}: {
  data: Extract<Dashboard, { metrics: Row }>;
}) {
  const { metrics } = data;
  return (
    <section className="space-y-5">
      <p>
        Nairobi business date {data.businessDate} ·{' '}
        <Link to="/portfolio/properties" className="text-primary-700 underline">
          Portfolio reports
        </Link>
      </p>
      <Cards
        metrics={metrics}
        links={[
          ['landlords', 'Landlords', '/portfolio/landlords'],
          ['properties', 'Properties', '/portfolio/properties'],
          ['buildings', 'Buildings', '/portfolio/properties'],
          ['units', 'Non-archived units', '/portfolio/units'],
          ['tenants', 'Tenants', '/portfolio/tenants'],
          ['active_leases', 'Effective active leases', '/leases?status=ACTIVE'],
          ['scheduled_leases', 'Scheduled leases', '/leases?status=SCHEDULED'],
          ['occupancy_rate', 'Contractual occupancy', '/portfolio/occupancy'],
          ['available', 'Available units', '/portfolio/vacancies'],
          [
            'inspection',
            'Awaiting inspection',
            '/portfolio/units?unitStatus=PENDING_INSPECTION',
          ],
          [
            'maintenance',
            'Under maintenance',
            '/portfolio/units?unitStatus=UNDER_MAINTENANCE',
          ],
          [
            'pending_properties',
            'Awaiting verification',
            '/portfolio/properties?propertyStatus=PENDING_VERIFICATION',
          ],
          [
            'legacy_occupied',
            'Occupied without effective lease',
            '/portfolio/data-quality?search=OCCUPIED_WITHOUT_EFFECTIVE_LEASE',
          ],
        ]}
      />
      <RentSummary metrics={metrics} />
      <div className="grid gap-3 lg:grid-cols-2">
        <Quantities
          heading="Unit availability and occupancy"
          quantities={{
            contractual: metrics['contractual'] ?? null,
            physical: metrics['physical'] ?? null,
            available: metrics['available'] ?? null,
            reserved: metrics['reserved'] ?? null,
            inactive: metrics['inactive'] ?? null,
            pending_vacation: metrics['pending_vacation'] ?? null,
            pending_inspection: metrics['inspection'] ?? null,
            under_maintenance: metrics['maintenance'] ?? null,
            unavailable: metrics['unavailable'] ?? null,
          }}
        />
        <Quantities
          heading="Upcoming lease expirations"
          quantities={data.expiryBuckets}
        />
        <Quantities
          heading="Property classifications"
          quantities={Object.fromEntries(
            data.classifications.map(({ classification, count }) => [
              classification.toLowerCase(),
              count,
            ])
          )}
        />
        <Card className="p-4">
          <h2 className="font-semibold">Recent activity</h2>
          {data.recentActivity.length ? (
            <div className="mt-3 overflow-x-auto rounded-lg border" role="region" aria-label="Recent activity" tabIndex={0}>
              <table className="w-full text-left text-sm">
                <thead className="bg-gray-50 dark:bg-slate-800">
                  <tr>
                    <th scope="col" className="px-3 py-2">Activity</th>
                    <th scope="col" className="px-3 py-2">Record</th>
                    <th scope="col" className="px-3 py-2">Time (EAT)</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.recentActivity.map((event) => (
                    <tr key={event.id}>
                      <td className="px-3 py-2">{title(event.action.toLowerCase())}</td>
                      <td className="px-3 py-2">{event.entity.replace(/([a-z])([A-Z])/g, '$1 $2')}</td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <time dateTime={event.createdAt}>{activityTime.format(new Date(event.createdAt))}</time>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>No recent activity.</p>
          )}
        </Card>
      </div>
      <Link
        to="/portfolio/lease-expiries?window=30"
        className="text-primary-700 underline"
      >
        Review leases expiring within 30 days
      </Link>
    </section>
  );
}

export function PortfolioDashboard() {
  const [data, setData] = useState<Dashboard>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    void portfolioApi
      .dashboard()
      .then((value) => {
        if (active) setData(value);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, []);
  if (error)
    return <p role="alert">Could not load the operational dashboard.</p>;
  if (!data) return <p role="status">Loading dashboard…</p>;
  if (data.role === 'PROPERTY_MANAGER') return <PropertyManagerDashboardPage />;
  if (data.role === 'TENANT') return <TenantDashboardPage initial={data} />;
  if (data.role === 'LANDLORD')
    return <LandlordDashboardPage metrics={data.metrics} />;
  return <AdminDashboard data={data} />;
}
