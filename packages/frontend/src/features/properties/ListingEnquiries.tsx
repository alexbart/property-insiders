import { Badge } from '@/components/ui/Badge';
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableCell,
} from '@/components/ui/Table';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate, Outlet } from 'react-router-dom';
import { apiClient } from '@/lib/api';
import { env } from '@/lib/api/env';
import { useAuth } from '@/features/auth/AuthContext';

type Channel = 'CALLBACK' | 'EMAIL';
type Status = 'NEW' | 'ASSIGNED' | 'IN_PROGRESS' | 'CLOSED';
type Summary = {
  id: string;
  listingTitle: string;
  listingKind: 'RENTAL' | 'LAND' | 'PROPERTY';
  listingPrice: string;
  currency: string;
  propertyId: string;
  channel: Channel;
  status: Status;
  revision: number;
  assignmentId: string | null;
  followUpAt: string | null;
  createdAt: string;
  assignment: { user: { fullName: string | null; email: string } } | null;
};
type Detail = Summary & {
  name: string;
  contact: string;
  callbackWindow: string | null;
  message: string | null;
  events: Array<{
    revision: number;
    action: string;
    outcome: string | null;
    note: string | null;
    createdAt: string;
  }>;
};
type Inbox = { enquiries: Summary[]; hasMore: boolean };
type Assignment = { id: string; label: string };
const statusLabels: Record<Status, string> = {
  NEW: 'New',
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In progress',
  CLOSED: 'Closed',
};
const control =
  'rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900';
const action =
  'rounded-lg bg-teal-800 px-4 py-2 font-medium text-white disabled:opacity-50';
const endpoint = '/operations/listing-enquiries';
const time = new Intl.DateTimeFormat('en-KE', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Africa/Nairobi',
});
const label = (value: string) => value.toLowerCase().replace(/_/g, ' ');
const money = (value: string, currency: string) =>
  new Intl.NumberFormat('en-KE', {
    style: 'currency',
    currency,
    currencyDisplay: 'code',
  }).format(Number(value));

export function PublicEnquiry({
  listingId,
  title,
}: {
  listingId: string;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<Channel>('CALLBACK');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState('');
  const attempt = useRef<{ payload: string; key: string }>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const payload = JSON.stringify({
      name: fields.get('name'),
      contact: fields.get('contact'),
      channel,
      ...(channel === 'CALLBACK'
        ? { callbackWindow: fields.get('callbackWindow') }
        : {}),
      message: fields.get('message'),
    });
    if (attempt.current?.payload !== payload)
      attempt.current = { payload, key: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      const response = await fetch(
        env.VITE_API_URL.replace(/\/$/, '') +
          '/public/listings/' +
          listingId +
          '/enquiries',
        {
          method: 'POST',
          credentials: 'omit',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': attempt.current.key,
          },
          body: payload,
        },
      );
      if (!response.ok) {
        const message =
          response.status === 404
            ? 'This listing is no longer available.'
            : response.status === 429
              ? 'Too many enquiries. Please try again later.'
              : response.status === 400
                ? 'Check your name and contact details, then try again.'
                : 'Could not send your enquiry. Please try again.';
        setError(message);
        return;
      }
      const data = (await response.json()) as { reference: string };
      setReceipt(data.reference);
    } catch {
      setError('Could not send your enquiry. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (receipt)
    return (
      <p role="status">
        We received your enquiry. Your reference is <strong>{receipt}</strong>.
      </p>
    );
  if (!open)
    return (
      <button className={action} onClick={() => setOpen(true)}>
        Enquire about this listing
      </button>
    );
  return (
    <form
      className="grid max-w-xl gap-3 rounded-xl border bg-white p-5"
      onSubmit={(event) => void submit(event)}
    >
      <h2 className="text-xl font-semibold">Enquire about {title}</h2>
      <p>
        Property Insiders will use these details to respond to your enquiry.
      </p>
      <label className="grid gap-1">
        Your name
        <input
          className={control}
          name="name"
          autoComplete="name"
          minLength={2}
          maxLength={100}
          required
        />
      </label>
      <label className="grid gap-1">
        How should we respond?
        <select
          className={control}
          value={channel}
          onChange={(event) =>
            setChannel(event.target.value === 'EMAIL' ? 'EMAIL' : 'CALLBACK')
          }
        >
          <option value="CALLBACK">Phone callback</option>
          <option value="EMAIL">Email</option>
        </select>
      </label>
      {channel === 'CALLBACK' ? (
        <>
          <label className="grid gap-1">
            Phone number
            <input
              key="phone"
              className={control}
              name="contact"
              type="tel"
              autoComplete="tel"
              maxLength={24}
              required
            />
          </label>
          <label className="grid gap-1">
            Preferred callback time in EAT (optional)
            <input className={control} name="callbackWindow" maxLength={100} />
          </label>
        </>
      ) : (
        <label className="grid gap-1">
          Email address
          <input
            key="email"
            className={control}
            name="contact"
            type="email"
            autoComplete="email"
            maxLength={254}
            required
          />
        </label>
      )}
      <label className="grid gap-1">
        Message (optional)
        <textarea className={control} name="message" maxLength={1000} />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className={action} disabled={busy}>
        {busy ? 'Sending…' : 'Send enquiry'}
      </button>
    </form>
  );
}

function EnquiryDetail({
  row,
  admin,
  saved,
}: {
  row: Detail;
  admin: boolean;
  saved: (row: Detail) => void;
}) {
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [target, setTarget] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const closed = row.status === 'CLOSED';

  useEffect(() => {
    if (!admin || closed) return;
    const controller = new AbortController();
    void apiClient
      .get<{ assignments: Assignment[] }>(
        endpoint + '/' + row.id + '/eligible-assignments',
        { signal: controller.signal },
      )
      .then(({ data }) => {
        if (!controller.signal.aborted) setAssignments(data.assignments);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError('Could not load eligible property managers.');
      });
    return () => controller.abort();
  }, [admin, row.id, closed]);

  async function save(body: object) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await apiClient.post<Detail>(
        endpoint + '/' + row.id + '/actions',
        { ...body, revision: row.revision },
      );
      saved(result.data);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Could not update the enquiry.',
      );
    } finally {
      setBusy(false);
    }
  }

  function record(
    event: FormEvent<HTMLFormElement>,
    eventAction: 'CALLBACK' | 'EMAIL_RECORDED' | 'FOLLOW_UP' | 'CLOSE',
  ) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const follow = String(fields.get('followUpAt') ?? '');
    const next = follow ? new Date(follow + ':00+03:00').toISOString() : null;
    void save({
      action: eventAction,
      ...(eventAction === 'FOLLOW_UP' || (eventAction !== 'CLOSE' && follow)
        ? { followUpAt: next }
        : {}),
      ...(eventAction !== 'FOLLOW_UP'
        ? { outcome: fields.get('outcome'), note: fields.get('note') }
        : {}),
    });
  }

  return (
    <section
      aria-label="Enquiry detail"
      className="space-y-4 rounded-xl border p-4"
    >
      <h2 className="text-lg font-semibold">
        {row.listingTitle} · {statusLabels[row.status]}
      </h2>
      <p>
        Enquiry reference <strong>{row.id}</strong>
      </p>
      <p>
        {listingKindLabel[row.listingKind]} ·{' '}
        {money(row.listingPrice, row.currency)}
      </p>
      <p>
        {row.name} · {row.channel === 'CALLBACK' ? 'Callback' : 'Email'} ·{' '}
        <strong>{row.contact}</strong>
      </p>
      {row.callbackWindow && (
        <p>Preferred callback time in EAT: {row.callbackWindow}</p>
      )}
      {row.message && <p className="whitespace-pre-wrap">{row.message}</p>}
      {row.followUpAt && (
        <p>
          Follow-up due {time.format(new Date(row.followUpAt))} EAT
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {!closed && admin && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void save({ action: 'ASSIGN', assignmentId: target });
          }}
        >
          <label className="grid gap-1">
            Eligible property manager
            <select
              className={control}
              value={target}
              onChange={(event) => setTarget(event.target.value)}
              required
            >
              <option value="">Select manager</option>
              {assignments.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <button className={action} disabled={busy || !target}>
            Assign enquiry
          </button>
        </form>
      )}
      {!closed && (
        <>
          <form
            key={row.revision}
            className="grid gap-2"
            onSubmit={(event) =>
              record(
                event,
                row.channel === 'CALLBACK' ? 'CALLBACK' : 'EMAIL_RECORDED',
              )
            }
          >
            <h3 className="font-medium">
              {row.channel === 'CALLBACK'
                ? 'Record a callback'
                : 'Record a manual email reply'}
            </h3>
            {row.channel === 'EMAIL' && (
              <p>
                Reply from the monitored agency mailbox, then record the outcome
                here.
              </p>
            )}
            <label className="grid gap-1">
              Outcome
              <select className={control} name="outcome">
                {row.channel === 'CALLBACK' ? (
                  <>
                    <option value="REACHED">Reached</option>
                    <option value="NO_ANSWER">No answer</option>
                  </>
                ) : (
                  <option value="STAFF_REPORTED_SENT">
                    Sent from agency mailbox
                  </option>
                )}
                <option value="FOLLOW_UP_REQUESTED">Follow-up requested</option>
              </select>
            </label>
            <label className="grid gap-1">
              Internal note (optional)
              <textarea className={control} name="note" maxLength={1000} />
            </label>
            <label className="grid gap-1">
              Next follow-up in EAT (optional)
              <input
                className={control}
                name="followUpAt"
                type="datetime-local"
              />
            </label>
            <button className={action} disabled={busy}>
              {row.channel === 'CALLBACK'
                ? 'Save callback outcome'
                : 'Save email record'}
            </button>
          </form>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => record(event, 'FOLLOW_UP')}
          >
            <label className="grid gap-1">
              Set or clear follow-up in EAT
              <input
                className={control}
                name="followUpAt"
                type="datetime-local"
              />
            </label>
            <button className={control} disabled={busy}>
              Update follow-up
            </button>
          </form>
          {confirmClose ? (
            <form
              className="grid gap-2"
              onSubmit={(event) => record(event, 'CLOSE')}
            >
              <label className="grid gap-1">
                Close reason
                <select name="outcome" className={control}>
                  <option value="RESOLVED">Resolved</option>
                  <option value="CUSTOMER_DECLINED">Customer declined</option>
                  <option value="LISTING_UNAVAILABLE">
                    Listing unavailable
                  </option>
                  <option value="OTHER">Other</option>
                </select>
              </label>
              <label className="grid gap-1">
                Closure note (optional)
                <textarea name="note" className={control} maxLength={1000} />
              </label>
              <button className={action} disabled={busy}>
                Confirm closure
              </button>
            </form>
          ) : (
            <button className={control} onClick={() => setConfirmClose(true)}>
              Close enquiry
            </button>
          )}
        </>
      )}
      <h3 className="font-semibold">Enquiry history</h3>
      <div
        className="rounded-lg border dark:border-slate-700"
        role="region"
        aria-label="Enquiry history records"
        tabIndex={0}
      >
        <Table aria-label="Enquiry history" className="min-w-[31rem] text-left">
          <TableHeader className="bg-gray-50 text-gray-700 dark:bg-slate-800 dark:text-slate-200">
            <TableRow className="dark:border-slate-700 hover:bg-transparent">
              {['Date (EAT)', 'Action', 'Outcome', 'Note'].map((column) => (
                <th
                  key={column}
                  scope="col"
                  className="whitespace-nowrap px-4 py-3 font-semibold"
                >
                  {column}
                </th>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {row.events.map((event) => (
              <TableRow
                key={event.revision}
                className="dark:border-slate-700 dark:hover:bg-slate-800/60"
              >
                <TableCell className="whitespace-nowrap py-3">
                  <time dateTime={event.createdAt}>
                    {time.format(new Date(event.createdAt))}
                  </time>
                </TableCell>
                <th
                  scope="row"
                  className="whitespace-nowrap px-4 py-3 text-left font-medium capitalize"
                >
                  {label(event.action)}
                </th>
                <TableCell className="py-3 capitalize">
                  {event.outcome ? label(event.outcome) : '—'}
                </TableCell>
                <TableCell className="min-w-36 whitespace-pre-wrap break-words py-3">
                  {event.note || '—'}
                </TableCell>
              </TableRow>
            ))}
            {row.events.length === 0 && (
              <TableRow>
                <TableCell colSpan={4}>No events recorded.</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

export function ListingEnquiriesInbox() {
  const auth = useAuth();
  const admin = auth.hasRole('ADMIN') && auth.hasPermission('system:admin');
  const [query, setQuery] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState('');
  const [inbox, setInbox] = useState<Inbox>();
  const [detail, setDetail] = useState<Detail>();
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void apiClient
      .get<Inbox>(endpoint, {
        params: { ...query, page },
        signal: controller.signal,
      })
      .then(({ data }) => {
        if (!controller.signal.aborted) setInbox(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setInbox(undefined);
          setError('Could not load enquiries.');
        }
      });
    return () => controller.abort();
  }, [query, page, reload]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    void apiClient
      .get<Detail>(endpoint + '/' + selected, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setDetail(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setDetail(undefined);
          setDetailError('This enquiry is unavailable.');
        }
      });
    return () => controller.abort();
  }, [selected, reload]);

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setQuery(
      Object.fromEntries(
        Array.from(new FormData(event.currentTarget))
          .filter(([, value]) => Boolean(value))
          .map(([key, value]) => [key, String(value)]),
      ),
    );
  }

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Listing enquiries</h1>
      {admin && (
        <Link className="underline" to="/listings">
          Manage public listings
        </Link>
      )}
      <form className="flex flex-wrap items-end gap-2" onSubmit={filter}>
        <label className="grid gap-1">
          Status
          <select name="status" className={control}>
            <option value="">All statuses</option>
            {Object.entries(statusLabels).map(([value, description]) => (
              <option key={value} value={value}>
                {description}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          Listing type
          <select name="kind" className={control}>
            <option value="">All types</option>
            <option value="RENTAL">Rentals</option>
            <option value="LAND">Land</option>
            <option value="PROPERTY">Property</option>
          </select>
        </label>
        <label className="grid gap-1">
          Property ID
          <input name="propertyId" className={control} />
        </label>
        {admin && (
          <label className="grid gap-1">
            Assignment ID
            <input name="assignmentId" className={control} />
          </label>
        )}
        <label>
          <input name="due" type="checkbox" value="true" /> Follow-up due
        </label>
        <button className={control}>Filter enquiries</button>
      </form>
      {error && <p role="alert">{error}</p>}
      <section aria-labelledby="enquiry-register-heading" className="space-y-3">
        <div>
          <h2 id="enquiry-register-heading" className="font-semibold">
            Enquiry register
          </h2>
          <p className="text-sm text-gray-600 dark:text-slate-300">
            Dates and times shown in EAT.
          </p>
        </div>
        <div
          className="rounded-lg border border-gray-200 dark:border-slate-700 focus-ring"
          role="region"
          aria-label="Enquiry records"
          tabIndex={0}
        >
          <Table
            aria-label="Listing enquiry records"
            className="min-w-[54rem] text-left"
          >
            <TableHeader className="bg-gray-50 text-gray-700 dark:bg-slate-800 dark:text-slate-200">
              <TableRow className="dark:border-slate-700 hover:bg-transparent">
                {[
                  'Listing',
                  'Channel',
                  'Status',
                  'Assigned to',
                  'Received',
                  'Follow-up',
                  'Details',
                ].map((column) => (
                  <th
                    key={column}
                    scope="col"
                    className="whitespace-nowrap px-4 py-3 font-semibold"
                  >
                    {column}
                  </th>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {inbox?.enquiries.map((item) => (
                <TableRow
                  key={item.id}
                  className="dark:border-slate-700 dark:hover:bg-slate-800/60"
                >
                  <th
                    scope="row"
                    className="min-w-48 px-4 py-3 text-left font-medium"
                  >
                    {item.listingTitle}
                    <span className="mt-1 block text-xs font-normal text-gray-600 dark:text-slate-300">
                      {listingKindLabel[item.listingKind]}
                    </span>
                  </th>
                  <TableCell className="whitespace-nowrap py-3">
                    {item.channel === 'CALLBACK' ? 'Callback' : 'Email'}
                  </TableCell>
                  <TableCell className="whitespace-nowrap py-3">
                    <Badge
                      size="sm"
                      variant={
                        item.status === 'NEW'
                          ? 'warning'
                          : item.status === 'CLOSED'
                            ? 'success'
                            : 'default'
                      }
                    >
                      {statusLabels[item.status]}
                    </Badge>
                  </TableCell>
                  <TableCell className="min-w-32 break-words py-3">
                    {item.assignment
                      ? item.assignment.user.fullName ||
                        item.assignment.user.email
                      : 'Unassigned'}
                  </TableCell>
                  <TableCell className="whitespace-nowrap py-3">
                    <time dateTime={item.createdAt}>
                      {time.format(new Date(item.createdAt))}
                    </time>
                  </TableCell>
                  <TableCell className="whitespace-nowrap py-3">
                    {item.followUpAt ? (
                      <time dateTime={item.followUpAt}>
                        {time.format(new Date(item.followUpAt))}
                      </time>
                    ) : (
                      <span aria-label="No follow-up scheduled">—</span>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap py-3">
                    <button
                      type="button"
                      className="font-medium text-primary-700 underline dark:text-teal-300"
                      aria-label={
                        'Open enquiry for ' +
                        item.listingTitle +
                        ' (' +
                        (item.channel === 'CALLBACK' ? 'callback' : 'email') +
                        ')'
                      }
                      aria-expanded={detail?.id === item.id}
                      onClick={() => {
                        setDetail(undefined);
                        setDetailError('');
                        if (selected === item.id)
                          setReload((value) => value + 1);
                        else setSelected(item.id);
                      }}
                    >
                      View details
                    </button>
                  </TableCell>
                </TableRow>
              ))}
              {inbox?.enquiries.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center">
                    No enquiries in this view.
                  </TableCell>
                </TableRow>
              )}
              {!inbox && !error && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center">
                    <span role="status">Loading enquiries…</span>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </section>
      <div className="flex gap-2">
        {page > 1 && (
          <button className={control} onClick={() => setPage(page - 1)}>
            Previous
          </button>
        )}
        {inbox?.hasMore && page < 1000 && (
          <button className={control} onClick={() => setPage(page + 1)}>
            Next
          </button>
        )}
      </div>
      {detailError && <p role="alert">{detailError}</p>}
      {detail && (
        <EnquiryDetail
          key={detail.id}
          row={detail}
          admin={admin}
          saved={(row) => {
            setDetail(row);
            setReload((value) => value + 1);
          }}
        />
      )}
    </section>
  );
}

export function ListingEnquiriesRouteGuard() {
  const { hasRole, hasPermission } = useAuth();
  const allowed =
    (hasRole('ADMIN') && hasPermission('system:admin')) ||
    (hasRole('PROPERTY_MANAGER') && hasPermission('property:read'));
  return allowed ? <Outlet /> : <Navigate to="/dashboard" replace />;
}

const listingKindLabel = { RENTAL: 'Rental', LAND: 'Land', PROPERTY: 'Property' } as const;
