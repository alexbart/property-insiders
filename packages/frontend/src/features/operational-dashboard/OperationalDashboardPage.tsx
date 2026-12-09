import { useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import { Link } from 'react-router-dom';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/features/auth/AuthContext';

const endpoint = '/operations/dashboard';
const field = 'block w-full rounded border border-gray-300 p-2';
const titles: Record<string, string> = {
  maintenance_triage: 'Awaiting maintenance triage',
  ready_without_order: 'Ready without a work order',
  ready_convertible: 'Ready to convert with a unit',
  unitless_referrals: 'Property and building referrals',
  workload: 'Active work-order workload',
  work_overdue: 'Overdue work orders',
  completion_review: 'Completion awaiting review',
  reassignment: 'Work orders needing reassignment',
  closure_blockers: 'Work orders with open vendor engagements',
  vendor_open: 'Open vendor engagements',
  vendor_review: 'Vendor engagements needing review',
  vendor_overdue: 'Overdue vendor dispatches',
  inspection_upcoming: 'Upcoming inspections',
  inspection_overdue: 'Overdue inspections',
  inspection_review: 'Inspections awaiting review',
  unreferred_defects: 'Finalised defects without a referral',
};
const domainTitles: Record<string, string> = {
  maintenance: 'Maintenance',
  work: 'Work orders',
  vendor: 'Vendor coordination',
  inspection: 'Inspections',
};
const routes: Record<string, string> = {
  maintenance: '/maintenance',
  work: '/work-orders',
  vendor: '/work-orders',
  inspection: '/inspections',
};
type Row = {
  id: string;
  propertyId: string;
  status: string;
  sortAt: string;
  dueAt: string | null;
  reviewSince: string | null;
  inspectionId?: string;
  workOrderId?: string;
};
type Queue = {
  total: number;
  byStatus: Record<string, number>;
  items: Row[];
  nextCursor: string | null;
};
type Dashboard = {
  asOf: string;
  panels: Record<string, Record<string, Queue>>;
};
type Active = {
  domain: string;
  metric: string;
  page: Queue;
  asOf: string;
  propertyId: string;
};
const local = (value: string) =>
  new Date(value).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' });
const format = (value: string) => value.toLowerCase().replace(/_/g, ' ');
function elapsed(value: string, asOf: string) {
  const minutes = Math.max(
    0,
    Math.floor((new Date(asOf).getTime() - new Date(value).getTime()) / 60000),
  );
  return minutes >= 1440
    ? Math.floor(minutes / 1440) +
        'd ' +
        Math.floor((minutes % 1440) / 60) +
        'h'
    : minutes >= 60
      ? Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm'
      : minutes + 'm';
}
function message(error: unknown) {
  return isAxiosError<{ error?: { message?: string } }>(error)
    ? (error.response?.data.error?.message ??
        'The operational dashboard could not be loaded.')
    : 'The operational dashboard could not be loaded.';
}

export function OperationalDashboardPage() {
  const { hasRole } = useAuth();
  const personal =
    hasRole('CARETAKER') && !hasRole('ADMIN') && !hasRole('PROPERTY_MANAGER');
  const [filter, setFilter] = useState('');
  const [propertyId, setPropertyId] = useState('');
  const [overview, setOverview] = useState<Dashboard | null>(null);
  const [active, setActive] = useState<Active | null>(null);
  const [loading, setLoading] = useState(true);
  const [queueLoading, setQueueLoading] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let live = true;
    setOverview(null);
    setActive(null);
    setLoading(true);
    setError('');
    void apiClient
      .get<Dashboard>(endpoint, {
        params: { propertyId: propertyId || undefined },
      })
      .then(({ data }) => {
        if (live) setOverview(data);
      })
      .catch((failure: unknown) => {
        if (live) setError(message(failure));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [propertyId, refresh]);
  async function showQueue(domain: string, metric: string, cursor?: string) {
    const selected = propertyId;
    setQueueLoading(true);
    setError('');
    try {
      const { data } = await apiClient.get<Dashboard>(
        endpoint + '/queues/' + metric,
        { params: { propertyId: selected || undefined, cursor } },
      );
      const page = data.panels[domain]?.[metric];
      if (page)
        setActive({
          domain,
          metric,
          page,
          asOf: data.asOf,
          propertyId: selected,
        });
    } catch (failure) {
      setActive(null);
      setError(message(failure));
    } finally {
      setQueueLoading(false);
    }
  }
  return (
    <main className="mx-auto max-w-6xl space-y-5">
      <header>
        <h1 className="text-2xl font-semibold">
          {personal ? 'My assigned operations' : 'Operational dashboard'}
        </h1>
        <Link className="underline" to="/maintenance-calendar">Maintenance calendar</Link>
        {overview && (
          <p className="text-sm text-gray-600">
            Overview as of {local(overview.asOf)} (Nairobi)
          </p>
        )}
      </header>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setPropertyId(filter.trim());
          setRefresh((value) => value + 1);
        }}
      >
        <label>
          Property ID
          <input
            className={field}
            value={filter}
            maxLength={100}
            onChange={(event) => setFilter(event.target.value)}
          />
        </label>
        <Button type="submit" disabled={loading || queueLoading}>
          Apply filter
        </Button>
        <Button
          type="button"
          disabled={loading || queueLoading}
          onClick={() => setRefresh((value) => value + 1)}
        >
          Refresh
        </Button>
      </form>
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">Loading operational overview…</p>}
      {overview && Object.keys(overview.panels).length === 0 && (
        <p>No operational panels are available for your assignments.</p>
      )}
      {overview &&
        Object.entries(overview.panels).map(([domain, panel]) => (
          <section
            key={domain}
            aria-label={domainTitles[domain]}
            className="space-y-3"
          >
            <h2 className="text-lg font-semibold">{domainTitles[domain]}</h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {Object.entries(panel).map(([metric, page]) => (
                <li key={metric} className="space-y-2 rounded border p-3">
                  <h3 className="font-medium">{titles[metric]}</h3>
                  <p className="text-xl font-semibold">{page.total}</p>
                  {metric === 'maintenance_triage' && page.items[0] && (
                    <p className="text-sm">
                      Oldest {elapsed(page.items[0].sortAt, overview.asOf)}
                    </p>
                  )}
                  {metric === 'workload' &&
                    Object.entries(page.byStatus).map(([status, value]) => (
                      <p key={status} className="text-sm">
                        {format(status)} · {value}
                      </p>
                    ))}
                  <Button
                    disabled={queueLoading}
                    variant="ghost"
                    onClick={() => void showQueue(domain, metric)}
                  >
                    View {titles[metric]}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      {queueLoading && <p role="status">Loading queue…</p>}
      {active && active.propertyId === propertyId && !queueLoading && (
        <section
          className="space-y-3 rounded border p-4"
          aria-label="Operational queue"
        >
          <h2 className="text-lg font-semibold">{titles[active.metric]}</h2>
          <p className="text-sm text-gray-600">
            {active.page.total} matching · Queue as of {local(active.asOf)}{' '}
            (Nairobi)
          </p>
          {active.page.items.length === 0 ? (
            <p>No matching items.</p>
          ) : (
            <ul className="divide-y">
              {active.page.items.map((row) => (
                <li className="space-y-1 py-2" key={row.id}>
                  <p>
                    {format(row.status)} · Property {row.propertyId}
                  </p>
                  {row.dueAt && (
                    <p>Booking ends {local(row.dueAt)} (Nairobi)</p>
                  )}
                  {row.reviewSince && (
                    <p>
                      Awaiting review for{' '}
                      {elapsed(row.reviewSince, active.asOf)}
                    </p>
                  )}
                  <Link
                    className="text-blue-700 underline"
                    to={
                      routes[active.domain] +
                      '?open=' +
                      (row.workOrderId ?? row.inspectionId ?? row.id)
                    }
                  >
                    Open {domainTitles[active.domain]} record {row.id}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {active.page.nextCursor && (
            <Button
              disabled={queueLoading}
              onClick={() =>
                void showQueue(
                  active.domain,
                  active.metric,
                  active.page.nextCursor ?? undefined,
                )
              }
            >
              Next page
            </Button>
          )}
        </section>
      )}
    </main>
  );
}
