import { VendorCoordination } from '@/features/vendors/VendorPages';
import { useEffect, useState, type FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';

const root = '/operations/work-orders';
const assignments = '/admin/property-management-assignments';
const field = 'block w-full rounded border border-gray-300 p-2';
const caps = [
  'READ',
  'ASSIGN',
  'SCHEDULE',
  'EXECUTE',
  'VERIFY',
  'CANCEL',
  'ESTIMATE',
  'INSPECTION_READ',
  'INSPECTION_SCHEDULE',
  'INSPECTION_EXECUTE',
  'INSPECTION_REVIEW',
  'INSPECTION_REFER',
  'LISTING_ENQUIRY',
  'VENDOR_READ',
  'VENDOR_MANAGE',
];
const names: Record<string, string> = {
  ASSIGN: 'Assign worker',
  HANDOFF: 'Hand off active work',
  SCHEDULE: 'Schedule work',
  START: 'Start work',
  SUBMIT_COMPLETION: 'Submit completion',
  COMPLETE: 'Verify completion',
  REWORK: 'Return for rework',
  CANCEL: 'Cancel order',
  ESTIMATE: 'Record estimate',
};
type Order = {
  id: string;
  propertyId: string;
  unitId: string;
  brief: string;
  status: string;
  revision: number;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  needsReassignment: boolean;
  estimateMinor?: string | null;
  allowedActions?: string[];
  vendorAccess?: boolean;
  assignmentId?: string | null;
};
type History = {
  revision: number;
  kind: string;
  createdAt: string;
  details?: { evidence?: string; reason?: string; estimateMinor?: string };
};
type Candidate = {
  id: string;
  staffRole: string;
  userId: string;
  name: string | null;
};
type Assignment = {
  id: string;
  userId: string;
  propertyId: string;
  staffRole: string;
  startsAt: string;
  endsAt: string;
  revokedAt: string | null;
  capabilities: string[];
};
const label = (value: string) => value.toLowerCase().replace(/_/g, ' ');
const timestamp = (value: string) =>
  new Date(value).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' });
const nairobiInstant = (value: FormDataEntryValue | null) =>
  String(value) + ':00+03:00';
const errorText = (error: unknown) =>
  isAxiosError<{ error?: { message?: string } }>(error)
    ? (error.response?.data?.error?.message ?? 'The action failed. Try again.')
    : 'The action failed. Try again.';

export function WorkOrdersPage() {
  const { hasPermission, hasRole } = useAuth();
  const [query] = useSearchParams();
  const [orders, setOrders] = useState<Order[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [item, setItem] = useState<Order | null>(null);
  const [history, setHistory] = useState<History[]>([]);
  const [afterRevision, setAfterRevision] = useState<number | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [action, setAction] = useState('');
  const [propertyId, setPropertyId] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const admin = hasRole('ADMIN');
  useEffect(() => {
    let active = true;
    setLoading(true);
    void apiClient
      .get<{ items: Order[]; nextCursor: string | null }>(root, {
        params: { propertyId: propertyId || undefined },
      })
      .then(({ data }) => {
        if (active) {
          setOrders(data.items);
          setCursor(data.nextCursor);
        }
      })
      .catch((e: unknown) => {
        if (active) setError(errorText(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [propertyId, refresh]);

  async function timeline(id: string, after?: number) {
    const { data } = await apiClient.get<{
      items: History[];
      nextRevision: number | null;
    }>(root + '/' + id + '/history', { params: { afterRevision: after } });
    setHistory((previous) =>
      after === undefined ? data.items : [...previous, ...data.items],
    );
    setAfterRevision(data.nextRevision);
  }
  async function open(orderId: string) {
    setItem(null);
    const { data } = await apiClient.get<Order>(root + '/' + orderId);
    await timeline(orderId);
    const roster = data.allowedActions?.some(
      (value) => value === 'ASSIGN' || value === 'HANDOFF',
    )
      ? (
          await apiClient.get<{ items: Candidate[] }>(
            root + '/' + orderId + '/assignees',
          )
        ).data.items
      : [];
    setCandidates(roster);
    setAction(data.allowedActions?.[0] ?? '');
    setItem(data);
  }
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const linkedOrder = query.get('open');
  useEffect(() => {
    if (linkedOrder) void run(() => open(linkedOrder));
  }, [linkedOrder]);

  function convert(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void run(async () => {
      const { data } = await apiClient.post<Order>(root + '/convert', {
        requestId: values.get('requestId'),
        expectedRevision: Number(values.get('revision')),
        brief: values.get('brief'),
      });
      setRefresh((value) => value + 1);
      await open(data.id);
    });
  }
  function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item) return;
    const values = new FormData(event.currentTarget);
    const payload: Record<string, unknown> = {
      action,
      expectedRevision: item.revision,
    };
    switch (action) {
      case 'ASSIGN':
        payload['assignmentId'] = values.get('assignmentId');
        break;
      case 'HANDOFF':
        payload['assignmentId'] = values.get('assignmentId');
        payload['reason'] = values.get('reason');
        break;
      case 'SCHEDULE':
        payload['start'] = nairobiInstant(values.get('start'));
        payload['end'] = nairobiInstant(values.get('end'));
        break;
      case 'SUBMIT_COMPLETION':
        payload['evidence'] = values.get('evidence');
        break;
      case 'COMPLETE':
      case 'REWORK':
      case 'CANCEL':
        payload['reason'] = values.get('reason');
        break;
      case 'ESTIMATE':
        payload['estimateMinor'] = values.get('estimateMinor');
        break;
    }
    void run(async () => {
      try {
        await apiClient.post(root + '/' + item.id + '/actions', payload);
      } catch (failure) {
        if (isAxiosError(failure) && failure.response?.status === 409)
          await open(item.id);
        throw failure;
      }
      setRefresh((value) => value + 1);
      await open(item.id);
    });
  }
  return (
    <main className="mx-auto max-w-5xl space-y-5">
      <h1 className="text-2xl font-semibold">
        {hasRole('CARETAKER') && !admin && !hasRole('PROPERTY_MANAGER')
          ? 'My work orders'
          : 'Work orders'}
      </h1>
      {error && (
        <p role="alert">
          {error}{' '}
          <Button onClick={() => setRefresh((value) => value + 1)}>
            Refresh queue
          </Button>
        </p>
      )}
      {admin && hasPermission('work-order:convert') && (
        <form onSubmit={convert} className="space-y-3 rounded border p-4">
          <h2 className="text-lg font-semibold">
            Convert a ready maintenance request
          </h2>
          <label>
            Request ID
            <input
              className={field}
              name="requestId"
              defaultValue={query.get('requestId') ?? ''}
              required
            />
          </label>
          <label>
            Request revision
            <input
              className={field}
              name="revision"
              defaultValue={query.get('revision') ?? ''}
              type="number"
              min="0"
              required
            />
          </label>
          <label>
            Approved operational brief
            <textarea
              className={field}
              name="brief"
              minLength={5}
              maxLength={1000}
              required
            />
          </label>
          <p>Include only the task and operational details the worker needs.</p>
          <Button type="submit" disabled={busy}>
            Create work order
          </Button>
        </form>
      )}
      <label>
        Filter by property ID
        <input
          className={field}
          value={propertyId}
          onChange={(e) => setPropertyId(e.target.value)}
        />
      </label>
      {loading ? (
        <p role="status">Loading work orders…</p>
      ) : orders.length === 0 ? (
        <p>No work orders found.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border" tabIndex={0} role="region" aria-label="Work orders table">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="border-b bg-gray-50 text-gray-800"><tr>
              <th scope="col" className="p-3">Work order</th>
              <th scope="col" className="p-3">Status</th>
              <th scope="col" className="p-3">Scheduled start (EAT)</th>
              <th scope="col" className="p-3">Scheduled end (EAT)</th>
            </tr></thead>
            <tbody className="divide-y">
              {orders.map(order => <tr key={order.id} className="align-top">
                <th scope="row" className="p-3">
                  <Button className="h-auto whitespace-normal px-0 text-left" variant="ghost"
                    onClick={() => void run(() => open(order.id))} disabled={busy}>{order.brief}</Button>
                </th>
                <td className="p-3">
                  <span className="capitalize">{label(order.status)}</span>
                  {order.needsReassignment && <span className="block text-sm">Reassignment needed</span>}
                </td>
                <td className="whitespace-nowrap p-3">{order.scheduledStart
                  ? <time dateTime={order.scheduledStart}>{timestamp(order.scheduledStart)}</time> : '—'}</td>
                <td className="whitespace-nowrap p-3">{order.scheduledEnd
                  ? <time dateTime={order.scheduledEnd}>{timestamp(order.scheduledEnd)}</time> : '—'}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
      )}
      {!loading && cursor && (
        <Button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const { data } = await apiClient.get<{
                items: Order[];
                nextCursor: string | null;
              }>(root, {
                params: { cursor, propertyId: propertyId || undefined },
              });
              setOrders((previous) => [...previous, ...data.items]);
              setCursor(data.nextCursor);
            })
          }
        >
          More work orders
        </Button>
      )}
      {item && (
        <section
          aria-label="Work order details"
          className="space-y-3 rounded border p-4"
        >
          <h2 className="text-lg font-semibold">{item.brief}</h2>
          <p>
            {label(item.status)} · Property {item.propertyId} · Unit{' '}
            {item.unitId}
          </p>
          {item.needsReassignment && (
            <p role="status">
              The assigned worker is no longer eligible. Reassign this order.
            </p>
          )}
          {item.scheduledStart && item.scheduledEnd && (
            <p>
              {timestamp(item.scheduledStart)} to {timestamp(item.scheduledEnd)}{' '}
              (Nairobi)
            </p>
          )}
          {item.estimateMinor != null && (
            <p>
              Estimate: KES {item.estimateMinor.padStart(3, '0').slice(0, -2)}.
              {item.estimateMinor.padStart(3, '0').slice(-2)}
            </p>
          )}
          <VendorCoordination
            key={item.id}
            workOrderId={item.id}
            ask={item.vendorAccess === true}
          />
          <h3 className="font-semibold">Work history</h3>
          <ol className="list-inside list-disc">
            {history.map((event) => (
              <li key={event.revision}>
                <time dateTime={event.createdAt}>
                  {timestamp(event.createdAt)}
                </time>{' '}
                · {label(event.kind)}
                {event.details?.evidence && <p>{event.details.evidence}</p>}
                {event.details?.reason && <p>{event.details.reason}</p>}
              </li>
            ))}
          </ol>
          {afterRevision !== null && (
            <Button
              onClick={() => void run(() => timeline(item.id, afterRevision))}
              disabled={busy}
            >
              More history
            </Button>
          )}
          {action && (
            <form
              className="space-y-3"
              key={item.id + ':' + item.revision + ':' + action}
              onSubmit={update}
            >
              <label>
                Action
                <select
                  className={field}
                  value={action}
                  onChange={(e) => setAction(e.target.value)}
                >
                  {item.allowedActions?.map((value) => (
                    <option key={value} value={value}>
                      {names[value]}
                    </option>
                  ))}
                </select>
              </label>
              {['ASSIGN', 'HANDOFF'].includes(action) && (
                <label>
                  Eligible worker
                  <select
                    className={field}
                    name="assignmentId"
                    required
                    defaultValue=""
                  >
                    <option value="" disabled>
                      Select an eligible assignment
                    </option>
                    {candidates
                      .filter(
                        (candidate) =>
                          action !== 'HANDOFF' ||
                          candidate.id !== item.assignmentId,
                      )
                      .map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.name ?? candidate.userId} ·{' '}
                          {label(candidate.staffRole)}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              {action === 'SCHEDULE' && (
                <>
                  <label>
                    Start (Nairobi)
                    <input
                      className={field}
                      name="start"
                      type="datetime-local"
                      required
                    />
                  </label>
                  <label>
                    End (Nairobi)
                    <input
                      className={field}
                      name="end"
                      type="datetime-local"
                      required
                    />
                  </label>
                </>
              )}
              {action === 'SUBMIT_COMPLETION' && (
                <label>
                  Completion evidence
                  <textarea
                    className={field}
                    name="evidence"
                    required
                    maxLength={1000}
                  />
                </label>
              )}
              {['COMPLETE', 'REWORK', 'CANCEL', 'HANDOFF'].includes(action) && (
                <label>
                  Reason
                  <textarea
                    className={field}
                    name="reason"
                    required
                    maxLength={1000}
                  />
                </label>
              )}
              {action === 'ESTIMATE' && (
                <label>
                  Estimate (KES minor units)
                  <input
                    className={field}
                    name="estimateMinor"
                    inputMode="numeric"
                    pattern="0|[1-9][0-9]{0,14}"
                    required
                  />
                </label>
              )}
              <Button type="submit" disabled={busy}>
                Apply action
              </Button>
            </form>
          )}
        </section>
      )}
    </main>
  );
}

export function OperationsAssignmentsPage() {
  const [items, setItems] = useState<Assignment[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<Assignment | null>(null);
  const [role, setRole] = useState('CARETAKER');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<
    Array<{ kind: string; reason?: string; id: string }>
  >([]);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  async function load(after?: string) {
    const { data } = await apiClient.get<{
      items: Assignment[];
      nextCursor: string | null;
    }>(assignments, { params: { cursor: after } });
    setItems((previous) => (after ? [...previous, ...data.items] : data.items));
    setCursor(data.nextCursor);
  }
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load().catch((e: unknown) => setError(errorText(e)));
  }, []);
  function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    void run(async () => {
      await apiClient.post(assignments, {
        userId: values.get('userId'),
        propertyId: values.get('propertyId'),
        staffRole: role,
        startsAt: nairobiInstant(values.get('startsAt')),
        endsAt: nairobiInstant(values.get('endsAt')),
        evidenceReference: values.get('evidenceReference'),
        capabilities: values.getAll('capabilities'),
        ...(replacing ? { supersedesId: replacing.id } : {}),
      });
      form.reset();
      setReplacing(null);
      await load();
    });
  }
  async function openHistory(assignmentId: string, after?: string) {
    const { data } = await apiClient.get<{
      items: Array<{ kind: string; reason?: string; id: string }>;
      nextCursor: string | null;
    }>(assignments + '/' + assignmentId + '/history', { params: { after } });
    setHistory((previous) =>
      after ? [...previous, ...data.items] : data.items,
    );
    setHistoryId(assignmentId);
    setHistoryCursor(data.nextCursor);
  }
  return (
    <main className="mx-auto max-w-5xl space-y-5">
      <h1 className="text-2xl font-semibold">
        Property operations assignments
      </h1>
      {error && <p role="alert">{error}</p>}
      <form
        key={replacing?.id ?? 'new'}
        onSubmit={approve}
        className="space-y-3 rounded border p-4"
      >
        <h2 className="text-lg font-semibold">
          {replacing ? 'Supersede assignment' : 'Approve verified assignment'}
        </h2>
        <label>
          Staff user ID
          <input
            className={field}
            name="userId"
            required
            defaultValue={replacing?.userId ?? ''}
            readOnly={Boolean(replacing)}
          />
        </label>
        <label>
          Property ID
          <input
            className={field}
            name="propertyId"
            required
            defaultValue={replacing?.propertyId ?? ''}
            readOnly={Boolean(replacing)}
          />
        </label>
        <label>
          Role
          <select
            className={field}
            value={role}
            onChange={(e) => setRole(e.target.value)}
          >
            <option value="CARETAKER">Caretaker</option>
            <option value="PROPERTY_MANAGER">Property manager</option>
          </select>
        </label>
        <label>
          Effective start (Nairobi)
          <input
            className={field}
            name="startsAt"
            type="datetime-local"
            required
          />
        </label>
        <label>
          Effective end (Nairobi, exclusive)
          <input
            className={field}
            name="endsAt"
            type="datetime-local"
            required
          />
        </label>
        <label>
          Protected verification reference
          <input
            className={field}
            name="evidenceReference"
            required
            maxLength={1000}
          />
        </label>
        <fieldset key={role}>
          <legend>Operational capabilities</legend>
          {(role === 'CARETAKER' ? ['READ', 'EXECUTE', 'INSPECTION_READ', 'INSPECTION_EXECUTE'] : caps).map((cap) => (
            <label className="block" key={cap}>
              <input
                type="checkbox"
                name="capabilities"
                value={cap}
                defaultChecked={
                  replacing?.capabilities.includes(cap) ??
                  ['READ', 'EXECUTE'].includes(cap)
                }
              />{' '}
              {label(cap)}
            </label>
          ))}
        </fieldset>
        <Button type="submit" disabled={busy}>
          {replacing ? 'Approve replacement' : 'Approve assignment'}
        </Button>
        {replacing && (
          <Button type="button" onClick={() => setReplacing(null)}>
            Cancel replacement
          </Button>
        )}
      </form>
      {items.length === 0 && <p>No assignments found.</p>}
      <ul className="space-y-3">
        {items.map((item) => (
          <li key={item.id} className="space-y-2 rounded border p-3">
            <p>
              {label(item.staffRole)} · {item.userId} · Property{' '}
              {item.propertyId} ·{' '}
              {item.revokedAt
                ? 'Revoked'
                : new Date(item.endsAt) <= new Date()
                  ? 'Expired'
                  : new Date(item.startsAt) > new Date()
                    ? 'Scheduled'
                    : 'Effective'}
            </p>
            <p>
              {timestamp(item.startsAt)} to {timestamp(item.endsAt)} (Nairobi)
            </p>
            <Button
              disabled={busy}
              onClick={() => void run(() => openHistory(item.id))}
            >
              Assignment history
            </Button>
            {!item.revokedAt && (
              <>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setRole(item.staffRole);
                    setReplacing(item);
                  }}
                >
                  Supersede
                </Button>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    const values = new FormData(event.currentTarget);
                    void run(async () => {
                      await apiClient.post(
                        assignments + '/' + item.id + '/revoke',
                        { reason: values.get('reason') },
                      );
                      await load();
                    });
                  }}
                >
                  <label>
                    Revocation reason
                    <input
                      className={field}
                      name="reason"
                      required
                      maxLength={1000}
                    />
                  </label>
                  <Button type="submit" disabled={busy}>
                    Revoke assignment
                  </Button>
                </form>
              </>
            )}
          </li>
        ))}
      </ul>
      {cursor && (
        <Button disabled={busy} onClick={() => void run(() => load(cursor))}>
          More assignments
        </Button>
      )}
      {historyId && (
        <section aria-label="Assignment history">
          <h2 className="font-semibold">Assignment history</h2>
          <ul>
            {history.map((event) => (
              <li key={event.id}>
                {label(event.kind)}
                {event.reason && ' · ' + event.reason}
              </li>
            ))}
          </ul>
          {historyCursor && (
            <Button
              disabled={busy}
              onClick={() =>
                void run(() => openHistory(historyId, historyCursor))
              }
            >
              More history
            </Button>
          )}
        </section>
      )}
    </main>
  );
}
