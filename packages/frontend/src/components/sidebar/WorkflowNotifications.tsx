import { isAxiosError } from 'axios';
import { Bell } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { apiClient } from '@/lib/api';
import { showWaterReviewLinks } from '@/features/water-meters/WaterMetersPage';

type AlertItem = { href: string; label: string; count: number };
type Source = { name: string; load: () => Promise<AlertItem | AlertItem[] | null> };
type Result = { source: string; alert: AlertItem | AlertItem[] | null; failed: boolean };
type NoticeCounts = Partial<
  Record<'SUBMITTED' | 'ACCEPTED' | 'REJECTED', number>
>;
const changed = 'workflow-notifications-changed';

export function refreshWorkflowNotifications() {
  window.dispatchEvent(new Event(changed));
}

async function countAlert(
  path: string,
  href: string,
  title: string,
): Promise<AlertItem | null> {
  const { data } = await apiClient.get<{ count: number }>(path);
  return data.count > 0
    ? { href, count: data.count, label: title + ' (' + data.count + ')' }
    : null;
}

async function noticeAlert(staff: boolean): Promise<AlertItem | null> {
  const endpoint = staff ? '/admin/tenant-notices' : '/tenant/notices';
  const { data } = await apiClient.get<{ counts: NoticeCounts }>(
    endpoint + '/status-summary',
  );
  const {
    SUBMITTED: pending = 0,
    ACCEPTED: accepted = 0,
    REJECTED: rejected = 0,
  } = data.counts;
  if (staff) {
    return pending > 0
      ? {
          href: '/tenant-notices',
          label: 'Tenant notices awaiting review (' + pending + ')',
          count: pending,
        }
      : null;
  }
  return pending + accepted + rejected > 0
    ? {
        href: '/my-notices',
        label:
          'Move-out notices · ' +
          pending +
          ' pending, ' +
          accepted +
          ' accepted, ' +
          rejected +
          ' rejected',
        count: 0,
      }
    : null;
}

async function agreementAlert(): Promise<AlertItem | null> {
  const { data } = await apiClient.get<{ pending: boolean }>(
    '/agreements/status',
  );
  return data.pending
    ? {
        href: '/agreements',
        label: 'Agreement acknowledgement required',
        count: 1,
      }
    : null;
}

async function maintenanceAlerts(): Promise<AlertItem[]> {
  const { data } = await apiClient.get<{ approved: string[]; dispatched: string[] }>(
    '/tenant/maintenance/notifications',
  );
  const alert = (id: string, label: string) => ({
    href: '/my-maintenance?open=' + encodeURIComponent(id), label, count: 1,
  });
  return [
    ...data.dispatched.map(id => alert(id, 'Maintenance contractor dispatched')),
    ...data.approved.map(id => alert(id, 'Maintenance request approved')),
  ];
}

async function waterAlerts(): Promise<AlertItem[]> {
  type ReadingLink = { id: string; propertyId: string; unitId: string };
  const { data } = await apiClient.get<{ pending: ReadingLink[]; approved: ReadingLink[] }>(
    '/water-meters/notifications',
  ).catch((error: unknown) => {
    if (isAxiosError(error) && error.response?.status === 404) {
      return { data: { pending: [], approved: [] } };
    }
    throw error;
  });
  const alert = ({ id, propertyId, unitId }: ReadingLink, label: string) => ({
    href: '/water-meters/' + encodeURIComponent(propertyId) + '?' +
      new URLSearchParams({ unit: unitId, reading: id }).toString(),
    label, count: 1,
  });
  return [
    ...data.pending.map(reading => alert(reading, 'Water reading awaiting review')),
    ...data.approved.map(reading => alert(reading, 'Water reading approved')),
  ];
}

export function WorkflowNotifications({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const { user, hasRole, hasPermission } = useAuth();
  const { key: page } = useLocation();
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    key: string;
    results: Result[];
  }>();
  const admin = hasRole('ADMIN');
  const tenant = hasRole('TENANT');
  const approvals = admin && hasPermission('system:admin');
  const staffNotices = admin && hasPermission('lease:terminate');
  const tenantNotices = tenant && hasPermission('maintenance:own');
  const deposits =
    tenant &&
    (import.meta.env.DEV || import.meta.env.VITE_HOSTED_UAT === 'true');
  const handovers = tenant && import.meta.env['VITE_HANDOVER_UAT_ENABLED'] === 'true' &&
    (import.meta.env.DEV || import.meta.env.VITE_HOSTED_UAT === 'true');
  const agreements = !admin && (tenant || hasRole('LANDLORD'));
  const water = showWaterReviewLinks && (
    approvals || (hasRole('OPERATIONS_OFFICER') && hasPermission('officer-property:read')) ||
    ((hasRole('PROPERTY_MANAGER') || hasRole('CARETAKER')) && hasPermission('work-order:read'))
  );
  const key = JSON.stringify([
    user?.id,
    page,
    revision,
    approvals,
    staffNotices,
    tenantNotices,
    deposits,
    agreements,
    handovers,
    water,
  ]);
  const expected =
    Number(approvals) +
    Number(staffNotices || tenantNotices) +
    Number(deposits) +
    Number(agreements) + Number(handovers) + Number(tenantNotices) + Number(water);

  useEffect(() => {
    const refresh = () => setRevision((value) => value + 1);
    window.addEventListener(changed, refresh);
    window.addEventListener('approval-inbox-changed', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener(changed, refresh);
      window.removeEventListener('approval-inbox-changed', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    const sources: Source[] = [
      ...(tenantNotices ? [{ name: 'Maintenance alerts', load: maintenanceAlerts }] : []),
      ...(water ? [{ name: 'Water reading alerts', load: waterAlerts }] : []),
      ...(approvals
        ? [
            {
              name: 'Pending approvals',
              load: () =>
                countAlert(
                  '/approvals/pending-count',
                  '/approvals',
                  'Pending approvals',
                ),
            },
          ]
        : []),
      ...(staffNotices || tenantNotices
        ? [{ name: 'Tenant notices', load: () => noticeAlert(staffNotices) }]
        : []),
      ...(deposits
        ? [
            {
              name: 'Deposit statements',
              load: () =>
                countAlert(
                  '/deposit-deductions/notifications',
                  '/deposit-deductions',
                  'Deposit statements awaiting acknowledgement',
                ),
            },
          ]
        : []),
      ...(handovers ? [{ name: 'Inspection handovers', load: () => countAlert(
        '/inspection-handovers/notifications', '/inspection-handovers', 'Inspection handovers awaiting acknowledgement',
      ) }] : []),
      ...(agreements
        ? [{ name: 'Agreement alerts', load: agreementAlert }]
        : []),
    ];
    let active = true;
    async function load({ name, load: fetchAlert }: Source) {
      let result: Result;
      try {
        result = { source: name, alert: await fetchAlert(), failed: false };
      } catch {
        result = { source: name, alert: null, failed: true };
      }
      if (active)
        setSnapshot((current) => ({
          key,
          results: [...(current?.key === key ? current.results : []), result],
        }));
    }
    sources.forEach((source) => {
      void load(source);
    });
    return () => {
      active = false;
    };
  }, [
    key,
    user?.id,
    approvals,
    staffNotices,
    tenantNotices,
    deposits,
    agreements,
    handovers,
    water,
  ]);

  const results = snapshot?.key === key ? snapshot.results : [];
  const alerts = results.flatMap((result) =>
    result.alert ?? [],
  );
  const failed = results.filter((result) => result.failed);
  const loading = Boolean(user?.id) && results.length < expected;
  const total = alerts.reduce((sum, alert) => sum + alert.count, 0);

  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Notifications"
        aria-expanded={open}
        className="relative rounded-full p-2 text-slate-300 hover:bg-white/10 hover:text-white focus:outline-none focus:ring-2 focus:ring-teal-300"
        onClick={() => {
          if (!open && !loading) setRevision((value) => value + 1);
          setOpen(!open);
        }}
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {total > 0 && (
          <span
            aria-label={total + ' pending notifications'}
            className="absolute right-0 top-0 rounded-full bg-teal-400 px-1 text-xs font-semibold text-slate-950"
          >
            {total}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-72 max-w-[calc(100vw-5rem)] rounded-lg border border-gray-200 bg-white py-2 shadow-lg">
          <h3 className="border-b border-gray-200 px-4 py-3 text-sm font-semibold text-gray-900">
            Notifications
          </h3>
          <div className="space-y-2 py-2 text-sm">
            {alerts.map((alert) => (
              <NavLink
                key={alert.href + alert.label}
                to={alert.href}
                onClick={() => setOpen(false)}
                className="block px-4 py-2 font-medium text-primary-700 hover:bg-slate-100"
              >
                {alert.label}
              </NavLink>
            ))}
            {loading && (
              <p role="status" className="px-4 text-gray-600">
                Loading notifications…
              </p>
            )}
            {failed.map((result) => (
              <p
                key={result.source}
                role="alert"
                className="px-4 text-gray-600"
              >
                {result.source} unavailable
              </p>
            ))}
            {failed.length > 0 && (
              <button
                type="button"
                className="px-4 text-primary-700"
                onClick={() => setRevision((value) => value + 1)}
              >
                Retry notifications
              </button>
            )}
            {!loading && failed.length === 0 && alerts.length === 0 && (
              <p className="px-4 text-gray-600">No new notifications</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
