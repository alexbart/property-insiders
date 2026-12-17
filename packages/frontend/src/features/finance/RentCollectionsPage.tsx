import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/features/auth/AuthContext';
import { apiClient } from '@/lib/api';
import { ForbiddenPage } from '@/pages/ForbiddenPage';
import { refreshWorkflowNotifications } from '@/components/sidebar/WorkflowNotifications';
import {
  rentCollectionsEnabled,
  rentCollectionsPath,
} from './rent-collections-config';
import {
  amount,
  errorText,
  field,
  outcomeLabel,
  type CollectionRow,
} from './rent-collections-model';
import { RentFollowUpDialog } from './RentFollowUpDialog';

const statuses: Record<string, string> = {
  ALL: 'All statuses',
  PAID: 'Paid',
  SETTLED: 'Settled by adjustment',
  PARTIAL: 'Partially paid',
  AWAITING: 'Awaiting payment',
  OVERDUE: 'Overdue',
  OUTSTANDING: 'Outstanding',
  REVIEW: 'Needs review',
  UNBILLED: 'No posted charge',
  RECENT: 'Payments allocated today',
};
const monthNow = () =>
  new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Africa/Nairobi',
  })
    .format(new Date())
    .slice(0, 7);

type View = 'ALL' | 'MINE' | 'FOLLOW_UPS';
type DialogMode = 'batch' | 'reassign' | 'record' | 'history';
type Results = {
  businessDate: string;
  rows: CollectionRow[];
  total: number;
  properties: Array<{ id: string; name: string }>;
};

export function RentCollectionsPage({ mine = false }: { mine?: boolean }) {
  const { hasPermission, hasRole, user } = useAuth();
  const [params] = useSearchParams();
  const canRead =
    hasPermission('rent-collections:read') &&
    (hasRole('ADMIN') || hasRole('FINANCE_OFFICER'));
  const canWork = hasPermission('rent-follow-up:own');
  const canAssign = hasRole('ADMIN') && hasPermission('rent-follow-up:assign');
  if (!rentCollectionsEnabled || (mine ? !canWork : !canRead))
    return <ForbiddenPage />;
  const view = mine
    ? 'MINE'
    : params.get('view') === 'FOLLOW_UPS'
      ? 'FOLLOW_UPS'
      : 'ALL';
  return (
    <Collections
      key={JSON.stringify([user?.id, view, params.toString()])}
      view={view}
      canAssign={canAssign}
    />
  );
}

function Collections({ view, canAssign }: { view: View; canAssign: boolean }) {
  const [params, setParams] = useSearchParams();
  const [result, setResult] = useState<Results>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<{
    mode: DialogMode;
    rows: CollectionRow[];
  }>();
  const period = params.get('month') ?? (view === 'ALL' ? monthNow() : '');
  const status = params.get('status') ?? (view === 'MINE' ? 'OVERDUE' : 'ALL');
  const property = params.get('propertyId') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setResult(undefined);
    void apiClient
      .get<Results>(rentCollectionsPath, {
        params: {
          view,
          month: period || undefined,
          status,
          propertyId: property || undefined,
          page,
        },
        signal: controller.signal,
      })
      .then(({ data }) => setResult(data))
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(errorText(failure));
      });
    return () => controller.abort();
  }, [view, period, status, property, page, revision]);

  function filter(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (name !== 'page') next.delete('page');
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next);
  }

  const rows = result?.rows ?? [];
  const eligible = rows.filter(
    (row) => row.chargeId && row.overdue && !row.task,
  );
  const chosen = eligible.filter((row) => selected.includes(row.chargeId!));
  const allSelected = eligible.length > 0 && chosen.length === eligible.length;
  const batchAllowed = canAssign && view === 'ALL';
  const lastPage = Math.max(1, Math.ceil((result?.total ?? 0) / 25));
  const title = view === 'MINE' ? 'My Rent Follow-ups' : 'Rent Collections';

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">{title}</h1>
          {result && (
            <p className="text-sm text-slate-600">
              Ledger balances as of {result.businessDate} (Nairobi)
            </p>
          )}
        </div>
        <Button
          variant="secondary"
          onClick={() => {
            setSelected([]);
            setRevision((value) => value + 1);
          }}
        >
          Refresh
        </Button>
      </header>
      {view !== 'MINE' && (
        <nav
          className="flex gap-4 border-b text-sm"
          aria-label="Rent collections views"
        >
          <Link
            to={rentCollectionsPath}
            aria-current={view === 'ALL' ? 'page' : undefined}
            className="pb-2 text-primary-700 aria-[current=page]:font-semibold"
          >
            Monthly collections
          </Link>
          <Link
            to={rentCollectionsPath + '?view=FOLLOW_UPS'}
            aria-current={view === 'FOLLOW_UPS' ? 'page' : undefined}
            className="pb-2 text-primary-700 aria-[current=page]:font-semibold"
          >
            Follow-up progress
          </Link>
        </nav>
      )}
      {message && (
        <p
          role="status"
          className="rounded-md bg-teal-50 p-3 text-sm text-teal-900"
        >
          {message}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-white p-4">
        <label className="text-sm">
          Rent month
          <input
            className={field}
            type="month"
            max={monthNow()}
            value={period}
            onChange={(e) => filter('month', e.target.value)}
          />
        </label>
        <label className="text-sm">
          Property
          <select
            className={field}
            value={property}
            onChange={(e) => filter('propertyId', e.target.value)}
          >
            <option value="">All properties</option>
            {property &&
              !result?.properties.some((choice) => choice.id === property) && (
                <option value={property}>Selected property</option>
              )}
            {result?.properties.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Payment status
          <select
            className={field}
            value={status}
            onChange={(e) => filter('status', e.target.value)}
          >
            {Object.entries(statuses).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {batchAllowed && (
          <Button
            className="sm:ml-auto"
            disabled={chosen.length === 0}
            onClick={() => setDialog({ mode: 'batch', rows: chosen })}
          >
            Review assignment{chosen.length > 0 && ' (' + chosen.length + ')'}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {!result && !error && <p role="status">Loading rent collections…</p>}
      {result && rows.length === 0 && (
        <p className="rounded-lg border bg-white p-5 text-sm text-slate-600">
          No cases match these filters.
        </p>
      )}
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                {batchAllowed && (
                  <th scope="col" className="p-3">
                    <input
                      type="checkbox"
                      aria-label="Select all eligible charges on this page"
                      checked={allSelected}
                      disabled={eligible.length === 0}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? eligible.map((row) => row.chargeId!)
                            : [],
                        )
                      }
                    />
                  </th>
                )}
                {[
                  'Tenant and unit',
                  'Due date',
                  'Billed (KES)',
                  'Paid (KES)',
                  'Balance (KES)',
                  'Payment status',
                  'Follow-up',
                ].map((label) => (
                  <th scope="col" className="whitespace-nowrap p-3" key={label}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((row) => {
                const key = row.chargeId ?? row.leaseId;
                const checked = selected.includes(key);
                const task = row.task;
                return (
                  <tr key={key}>
                    {batchAllowed && (
                      <td className="p-3">
                        {row.chargeId && row.overdue && !task && (
                          <input
                            type="checkbox"
                            aria-label={'Select ' + row.reference}
                            checked={checked}
                            onChange={() =>
                              setSelected((values) =>
                                checked
                                  ? values.filter((value) => value !== key)
                                  : [...values, key],
                              )
                            }
                          />
                        )}
                      </td>
                    )}
                    <th scope="row" className="p-3 font-medium">
                      {row.tenantName}
                      <span className="block font-normal text-slate-600">
                        {[row.property, row.unitReference, row.leaseReference]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </th>
                    <td className="whitespace-nowrap p-3">
                      {row.dueDate ?? '—'}
                      <span className="block text-xs text-slate-500">
                        {row.periodStart.slice(0, 7)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap p-3 tabular-nums">
                      {amount(row.billed)}
                    </td>
                    <td className="whitespace-nowrap p-3 tabular-nums">
                      {amount(row.allocated)}
                    </td>
                    <td className="whitespace-nowrap p-3 font-medium tabular-nums">
                      {amount(row.outstanding)}
                    </td>
                    <td className="p-3">
                      <span
                        className={
                          row.overdue
                            ? 'font-medium text-red-700'
                            : row.status === 'PAID'
                              ? 'font-medium text-teal-800'
                              : 'text-slate-800'
                        }
                      >
                        {statuses[row.status]}
                        {row.overdue &&
                          row.status === 'PARTIAL' &&
                          ' · overdue'}
                      </span>
                      {row.pendingPayment && (
                        <span className="block text-xs text-amber-800">
                          Payment awaiting verification
                        </span>
                      )}
                    </td>
                    <td className="p-3">
                      {task ? (
                        <>
                          <span className="block font-medium">
                            {task.settled
                              ? 'Settled'
                              : outcomeLabel[task.outcome]}
                          </span>
                          <span className="block text-xs text-slate-600">
                            {task.assignee} · {task.deadline}
                          </span>
                          {task.promisedOn && !task.settled && (
                            <span className="block text-xs">
                              Promised {task.promisedOn}
                            </span>
                          )}
                          <div className="mt-1 flex gap-2">
                            <button
                              className="text-primary-700 underline"
                              onClick={() =>
                                setDialog({
                                  mode:
                                    view === 'MINE' && row.overdue
                                      ? 'record'
                                      : 'history',
                                  rows: [row],
                                })
                              }
                            >
                              {view === 'MINE' && row.overdue
                                ? 'Record contact'
                                : 'History'}
                            </button>
                            {canAssign && view !== 'MINE' && row.overdue && (
                              <button
                                className="text-primary-700 underline"
                                onClick={() =>
                                  setDialog({ mode: 'reassign', rows: [row] })
                                }
                              >
                                Reassign
                              </button>
                            )}
                          </div>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {result && (page > 1 || lastPage > 1) && (
        <nav
          className="flex items-center justify-end gap-3 text-sm"
          aria-label="Collection pages"
        >
          <Button
            variant="secondary"
            disabled={page <= 1}
            onClick={() => filter('page', String(page - 1))}
          >
            Previous
          </Button>
          <span>
            Page {page} of {lastPage}
          </span>
          <Button
            variant="secondary"
            disabled={page >= lastPage}
            onClick={() => filter('page', String(page + 1))}
          >
            Next
          </Button>
        </nav>
      )}
      {dialog && result && (
        <RentFollowUpDialog
          rows={dialog.rows}
          mode={dialog.mode}
          today={result.businessDate}
          onClose={() => setDialog(undefined)}
          onSaved={(text) => {
            setMessage(text);
            setDialog(undefined);
            setSelected([]);
            setRevision((value) => value + 1);
            refreshWorkflowNotifications();
          }}
        />
      )}
    </div>
  );
}
