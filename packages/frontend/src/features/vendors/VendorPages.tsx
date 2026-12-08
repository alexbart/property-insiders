import { EntitySelector } from '@/components/ui/EntitySelector';
import { listProperties } from '@/features/properties/api';
import { useEffect, useState, type FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/features/auth/AuthContext';

const registry = '/admin/vendors';
const field = 'block w-full rounded border border-gray-300 p-2';
const categories = [
  'PLUMBING',
  'ELECTRICAL',
  'STRUCTURAL',
  'SECURITY',
  'OTHER',
];
const dateTime = (value: FormDataEntryValue | null) =>
  String(value) + ':00+03:00';
const time = (value: string) =>
  new Date(value).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' });
const label = (value: string) => value.toLowerCase().replace(/_/g, ' ');
const message = (error: unknown) =>
  isAxiosError<{ error?: { message?: string } }>(error)
    ? (error.response?.data.error?.message ??
      'The action could not be completed.')
    : 'The action could not be completed.';
type Page<T> = { items: T[]; nextCursor: string | null };
type Vendor = {
  id: string;
  displayName: string;
  type: string;
  status: string;
  revision: number;
  reference: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
};
type Approval = {
  id: string;
  propertyId: string;
  category: string;
  startsAt: string;
  endsAt: string;
  revokedAt: string | null;
};
type Engagement = {
  id: string;
  vendorDisplayName: string;
  brief: string;
  startsAt: string;
  endsAt: string;
  status: string;
  requiresReview?: boolean;
  revision?: number;
  workOrderId?: string;
};
type Event = { revision: number; kind: string; createdAt: string };
type Candidate = { id: string; displayName: string; reference: string };

function useOperation() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function VendorProfile({ vendor }: { vendor?: Vendor }) {
  return (
    <>
      <label>
        Vendor type
        <select
          className={field}
          name="type"
          defaultValue={vendor?.type ?? 'INDIVIDUAL'}
        >
          <option value="INDIVIDUAL">Individual contractor</option>
          <option value="ORGANISATION">Organisation</option>
        </select>
      </label>
      <label>
        Display name
        <input
          className={field}
          name="displayName"
          required
          minLength={2}
          maxLength={150}
          defaultValue={vendor?.displayName}
        />
      </label>
      <label>
        Operational contact
        <input
          className={field}
          name="contactName"
          maxLength={150}
          defaultValue={vendor?.contactName ?? ''}
        />
      </label>
      <label>
        Operational email
        <input
          className={field}
          name="email"
          type="email"
          maxLength={254}
          defaultValue={vendor?.email ?? ''}
        />
      </label>
      <label>
        Operational phone
        <input
          className={field}
          name="phone"
          type="tel"
          maxLength={30}
          defaultValue={vendor?.phone ?? ''}
        />
      </label>
    </>
  );
}
function readProfile(values: FormData) {
  return {
    type: values.get('type'),
    displayName: values.get('displayName'),
    contactName: values.get('contactName') || null,
    email: values.get('email') || null,
    phone: values.get('phone') || null,
  };
}
function WindowFields() {
  return (
    <>
      <label>
        Access start (Nairobi)
        <input
          className={field}
          name="startsAt"
          type="datetime-local"
          required
        />
      </label>
      <label>
        Access end (Nairobi, exclusive)
        <input className={field} name="endsAt" type="datetime-local" required />
      </label>
    </>
  );
}
const readWindow = (values: FormData) => ({
  startsAt: dateTime(values.get('startsAt')),
  endsAt: dateTime(values.get('endsAt')),
});

export function VendorRegistryPage() {
  const { busy, error, run } = useOperation();
  const [rows, setRows] = useState<Vendor[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [vendor, setVendor] = useState<Vendor | null>(null);
  const [approval, setApproval] = useState<Page<Approval>>({
    items: [],
    nextCursor: null,
  });
  const [services, setServices] = useState<Page<Engagement>>({
    items: [],
    nextCursor: null,
  });
  const [history, setHistory] = useState<{
    items: Event[];
    nextRevision: number | null;
  }>({ items: [], nextRevision: null });
  const [action, setAction] = useState('VERIFY');
  const [replace, setReplace] = useState<Approval | null>(null);
  async function list(cursor?: string) {
    const { data } = await apiClient.get<Page<Vendor>>(registry, {
      params: { cursor },
    });
    setRows((previous) => (cursor ? [...previous, ...data.items] : data.items));
    setNext(data.nextCursor);
  }
  useEffect(() => {
    void run(() => list());
  }, []);
  async function open(id: string) {
    const base = registry + '/' + id;
    const [item, approvals, engagements, events] = await Promise.all([
      apiClient.get<Vendor>(base),
      apiClient.get<Page<Approval>>(base + '/approvals'),
      apiClient.get<Page<Engagement>>(base + '/service-history'),
      apiClient.get<{ items: Event[]; nextRevision: number | null }>(
        base + '/history',
      ),
    ]);
    setVendor(item.data);
    setApproval(approvals.data);
    setServices(engagements.data);
    setHistory(events.data);
    setAction(
      item.data.status === 'ACTIVE'
        ? 'SUSPEND'
        : item.data.status === 'VERIFIED'
          ? 'ACTIVATE'
          : 'VERIFY',
    );
    setReplace(null);
  }
  function submit(
    event: FormEvent<HTMLFormElement>,
    task: (values: FormData) => Promise<void>,
  ) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void run(() => task(values));
  }
  const base = vendor ? registry + '/' + vendor.id : '';
  const options =
    vendor?.status === 'ACTIVE'
      ? ['SUSPEND', 'DEACTIVATE', 'REVIEW_PROFILE']
      : vendor?.status === 'VERIFIED'
        ? ['ACTIVATE', 'DEACTIVATE', 'REVIEW_PROFILE']
        : vendor?.status === 'INACTIVE'
          ? ['VERIFY', 'REVIEW_PROFILE']
          : ['VERIFY', 'DEACTIVATE', 'REVIEW_PROFILE'];
  return (
    <main className="mx-auto max-w-5xl space-y-5">
      <h1 className="text-2xl font-semibold">Vendors and contractors</h1>
      {error && <p role="alert">{error}</p>}
      <form
        className="space-y-3 rounded border p-4"
        onSubmit={(event) =>
          submit(event, async (values) => {
            const { data } = await apiClient.post<Vendor>(
              registry,
              readProfile(values),
            );
            await list();
            await open(data.id);
          })
        }
      >
        <h2 className="text-lg font-semibold">Register vendor</h2>
        <VendorProfile />
        <Button disabled={busy} type="submit">
          Register pending vendor
        </Button>
      </form>
      <section aria-label="Vendor directory" className="space-y-3">
        {rows.length === 0 && (
          <p>{busy ? 'Loading vendors…' : 'No vendors registered.'}</p>
        )}
        <ul className="divide-y rounded border">
          {rows.map((item) => (
            <li key={item.id} className="flex justify-between p-3">
              <Button
                disabled={busy}
                variant="ghost"
                onClick={() => void run(() => open(item.id))}
              >
                {item.displayName}
              </Button>
              <span>{label(item.status)}</span>
            </li>
          ))}
        </ul>
        {next && (
          <Button disabled={busy} onClick={() => void run(() => list(next))}>
            More vendors
          </Button>
        )}
      </section>
      {vendor && (
        <section
          className="space-y-4 rounded border p-4"
          aria-label="Vendor details"
        >
          <h2 className="text-lg font-semibold">{vendor.displayName}</h2>
          <p>
            {label(vendor.type)} · {label(vendor.status)} · {vendor.reference}
          </p>
          <form
            key={vendor.id + ':' + vendor.revision + ':' + action}
            className="space-y-3"
            onSubmit={(event) =>
              submit(event, async (values) => {
                await apiClient.post(base + '/actions', {
                  action,
                  expectedRevision: vendor.revision,
                  ...(action === 'VERIFY'
                    ? {
                        evidenceReference: values.get('evidenceReference'),
                        method: values.get('method'),
                      }
                    : action === 'ACTIVATE'
                      ? {}
                      : { reason: values.get('reason') }),
                  ...(action === 'REVIEW_PROFILE'
                    ? { profile: readProfile(values) }
                    : {}),
                });
                await list();
                await open(vendor.id);
              })
            }
          >
            <label>
              Vendor action
              <select
                className={field}
                value={action}
                onChange={(event) => setAction(event.target.value)}
              >
                {options.map((value) => (
                  <option key={value} value={value}>
                    {label(value)}
                  </option>
                ))}
              </select>
            </label>
            {action === 'VERIFY' && (
              <>
                <label>
                  Verification method
                  <input
                    className={field}
                    name="method"
                    required
                    maxLength={1000}
                  />
                </label>
                <label>
                  Protected evidence reference
                  <input
                    className={field}
                    name="evidenceReference"
                    required
                    maxLength={1000}
                  />
                </label>
              </>
            )}
            {action === 'REVIEW_PROFILE' && <VendorProfile vendor={vendor} />}
            {['SUSPEND', 'DEACTIVATE', 'REVIEW_PROFILE'].includes(action) && (
              <label>
                Review reason
                <textarea
                  className={field}
                  name="reason"
                  required
                  maxLength={1000}
                />
              </label>
            )}
            <Button disabled={busy} type="submit">
              Apply vendor action
            </Button>
          </form>
          <h3 className="font-semibold">Property approvals</h3>
          {vendor.status === 'ACTIVE' && (
            <form
              key={replace?.id ?? 'new'}
              className="space-y-3"
              onSubmit={(event) =>
                submit(event, async (values) => {
                  await apiClient.post(base + '/approvals', {
                    expectedRevision: vendor.revision,
                    propertyId: values.get('propertyId'),
                    category: values.get('category'),
                    evidenceReference: values.get('evidenceReference'),
                    ...readWindow(values),
                    ...(replace ? { supersedesId: replace.id } : {}),
                  });
                  await open(vendor.id);
                })
              }
            >
              {replace ? (
                <p>Property reference is retained from the existing approval.
                  <input type="hidden" name="propertyId" value={replace.propertyId} />
                </p>
              ) : <EntitySelector label="Property" name="propertyId" required disabled={busy} controlClass={field}
                search={async (search) => {
                  const { properties } = await listProperties({ search, limit: 30 });
                  return properties.filter(({ status }) => status !== 'ARCHIVED' && status !== 'INACTIVE')
                    .map(({ id, reference, name }) => ({ id, label: reference + ' · ' + name }));
                }} />}
              <label>
                Service category
                <select
                  className={field}
                  name="category"
                  defaultValue={replace?.category}
                >
                  {(replace ? [replace.category] : categories).map((value) => (
                    <option key={value} value={value}>
                      {label(value)}
                    </option>
                  ))}
                </select>
              </label>
              <WindowFields />
              <label>
                Approval evidence reference
                <input
                  className={field}
                  name="evidenceReference"
                  required
                  maxLength={1000}
                />
              </label>
              <Button disabled={busy} type="submit">
                {replace ? 'Approve replacement' : 'Approve property service'}
              </Button>
              {replace && (
                <Button type="button" onClick={() => setReplace(null)}>
                  Cancel replacement
                </Button>
              )}
            </form>
          )}
          <ul className="space-y-3">
            {approval.items.map((item) => (
              <li key={item.id} className="rounded border p-3">
                <p>
                  {item.propertyId} · {label(item.category)} ·{' '}
                  {time(item.startsAt)} to {time(item.endsAt)}
                  {item.revokedAt ? ' · revoked' : ''}
                </p>
                {!item.revokedAt && (
                  <>
                    {vendor.status === 'ACTIVE' && (
                      <Button disabled={busy} onClick={() => setReplace(item)}>
                        Supersede
                      </Button>
                    )}
                    <form
                      onSubmit={(event) =>
                        submit(event, async (values) => {
                          await apiClient.post(
                            base + '/approvals/' + item.id + '/revoke',
                            {
                              expectedRevision: vendor.revision,
                              reason: values.get('reason'),
                            },
                          );
                          await open(vendor.id);
                        })
                      }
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
                      <Button disabled={busy} type="submit">
                        Revoke approval
                      </Button>
                    </form>
                  </>
                )}
              </li>
            ))}
          </ul>
          {approval.nextCursor && (
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const { data } = await apiClient.get<Page<Approval>>(
                    base + '/approvals',
                    { params: { cursor: approval.nextCursor } },
                  );
                  setApproval({
                    items: [...approval.items, ...data.items],
                    nextCursor: data.nextCursor,
                  });
                })
              }
            >
              More approvals
            </Button>
          )}
          <h3 className="font-semibold">Service history</h3>
          {services.items.length === 0 && (
            <p>No vendor engagements recorded.</p>
          )}
          <ul>
            {services.items.map((item) => (
              <li key={item.id}>
                {item.vendorDisplayName} · {label(item.status)} ·{' '}
                {time(item.startsAt)} · {item.brief}
              </li>
            ))}
          </ul>
          {services.nextCursor && (
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const { data } = await apiClient.get<Page<Engagement>>(
                    base + '/service-history',
                    { params: { cursor: services.nextCursor } },
                  );
                  setServices({
                    items: [...services.items, ...data.items],
                    nextCursor: data.nextCursor,
                  });
                })
              }
            >
              More service history
            </Button>
          )}
          <h3 className="font-semibold">Registry audit history</h3>
          <ul>
            {history.items.map((item) => (
              <li key={item.revision}>
                {time(item.createdAt)} · {label(item.kind)}
              </li>
            ))}
          </ul>
          {history.nextRevision !== null && (
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const { data } = await apiClient.get<typeof history>(
                    base + '/history',
                    { params: { afterRevision: history.nextRevision } },
                  );
                  setHistory({
                    items: [...history.items, ...data.items],
                    nextRevision: data.nextRevision,
                  });
                })
              }
            >
              More registry history
            </Button>
          )}
        </section>
      )}
    </main>
  );
}

type EngagementPage = Page<Engagement> & {
  canManage: boolean;
  workRevision?: number;
};
export function VendorCoordination({
  workOrderId,
  ask,
}: {
  workOrderId: string;
  ask: boolean;
}) {
  const auth = useAuth();
  const permitted =
    ask &&
    (auth.hasPermission('vendor:read') ||
      auth.hasPermission('vendor:coordinate'));
  const { busy, error, run } = useOperation();
  const [result, setResult] = useState<EngagementPage | null>(null);
  const [candidates, setCandidates] = useState<Page<Candidate> | null>(null);
  const [planned, setPlanned] = useState<{
    startsAt: string;
    endsAt: string;
  } | null>(null);
  const base = '/operations/work-orders/' + workOrderId + '/vendor-engagements';
  async function load(cursor?: string) {
    const { data } = await apiClient.get<EngagementPage>(base, {
      params: { cursor },
    });
    setResult((previous) =>
      cursor && previous
        ? { ...data, items: [...previous.items, ...data.items] }
        : data,
    );
  }
  if (!permitted) return null;
  async function lookup(values: FormData) {
    const window = readWindow(values);
    const { data } = await apiClient.get<Page<Candidate>>(base + '/eligible', {
      params: window,
    });
    setPlanned(window);
    setCandidates(data);
  }
  const open = result?.items.some((item) =>
    ['PLANNED', 'DISPATCHED', 'OUTCOME_RECORDED'].includes(item.status),
  );
  return (
    <section
      className="space-y-3 rounded border p-4"
      aria-label="Vendor coordination"
    >
      <h3 className="font-semibold">Vendor coordination</h3>
      {!result && (
        <Button disabled={busy} onClick={() => void run(() => load())}>
          Load vendor engagements
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
      {result && (
        <>
          {result.items.length === 0 && <p>No vendor engagement recorded.</p>}
          {result.canManage && !open && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const values = new FormData(event.currentTarget);
                void run(() => lookup(values));
              }}
              className="space-y-3"
            >
              <WindowFields />
              <Button disabled={busy} type="submit">
                Find eligible vendors
              </Button>
            </form>
          )}
          {result.canManage && !open && planned && candidates && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const values = new FormData(event.currentTarget);
                void run(async () => {
                  await apiClient.post(base, {
                    expectedWorkRevision: result.workRevision,
                    approvalId: values.get('approvalId'),
                    brief: values.get('brief'),
                    ...planned,
                  });
                  setCandidates(null);
                  setPlanned(null);
                  await load();
                });
              }}
              className="space-y-3"
            >
              <EntitySelector label="Eligible vendor" name="approvalId" required controlClass={field}
                placeholder="Select an approved vendor" options={candidates.items.map(({ id, displayName, reference }) =>
                  ({ id, label: displayName + ' · ' + reference }))} />
              {candidates.items.length === 0 && (
                <p>No vendors cover this access window.</p>
              )}
              {candidates.nextCursor && (
                <Button
                  disabled={busy}
                  type="button"
                  onClick={() =>
                    void run(async () => {
                      const { data } = await apiClient.get<Page<Candidate>>(
                        base + '/eligible',
                        {
                          params: { ...planned, cursor: candidates.nextCursor },
                        },
                      );
                      setCandidates({
                        items: [...candidates.items, ...data.items],
                        nextCursor: data.nextCursor,
                      });
                    })
                  }
                >
                  More eligible vendors
                </Button>
              )}
              <label>
                External task brief
                <textarea
                  className={field}
                  name="brief"
                  required
                  maxLength={1000}
                />
              </label>
              <p>
                Include only the service and access details the vendor needs.
              </p>
              <Button
                disabled={busy || candidates.items.length === 0}
                type="submit"
              >
                Plan vendor engagement
              </Button>
            </form>
          )}
          <ul className="space-y-3">
            {result.items.map((item) => (
              <li key={item.id} className="rounded border p-3">
                <p>
                  {item.vendorDisplayName} · {label(item.status)}
                </p>
                <p>
                  {time(item.startsAt)} to {time(item.endsAt)} (Nairobi)
                </p>
                <p className="whitespace-pre-wrap">{item.brief}</p>
                {item.requiresReview && (
                  <p role="status">
                    Vendor approval requires review. Confirm containment with
                    the vendor if work was dispatched.
                  </p>
                )}
                {result.canManage && item.revision !== undefined && (
                  <EngagementActions
                    item={item}
                    busy={busy}
                    submit={(payload) =>
                      void run(async () => {
                        await apiClient.post(
                          base + '/' + item.id + '/actions',
                          { expectedRevision: item.revision, ...payload },
                        );
                        await load();
                      })
                    }
                  />
                )}
              </li>
            ))}
          </ul>
          {result.nextCursor && (
            <Button
              disabled={busy}
              onClick={() =>
                void run(() => load(result.nextCursor ?? undefined))
              }
            >
              More engagements
            </Button>
          )}
        </>
      )}
    </section>
  );
}

function EngagementActions({
  item,
  busy,
  submit,
}: {
  item: Engagement;
  busy: boolean;
  submit: (payload: object) => void;
}) {
  const options =
    item.status === 'PLANNED'
      ? item.requiresReview
        ? ['CANCEL']
        : ['DISPATCH', 'RESCHEDULE', 'CANCEL']
      : item.status === 'DISPATCHED'
        ? ['RECORD_OUTCOME', 'INTERRUPT']
        : item.status === 'OUTCOME_RECORDED'
          ? item.requiresReview
            ? ['INTERRUPT']
            : ['CLOSE', 'INTERRUPT']
          : [];
  const [selected, setSelected] = useState(options[0] ?? '');
  const action = options.includes(selected) ? selected : options[0];
  if (!action) return null;
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        submit({
          action,
          ...(action === 'RESCHEDULE'
            ? readWindow(values)
            : action === 'RECORD_OUTCOME'
              ? { outcome: values.get('outcome') }
              : ['INTERRUPT', 'CANCEL'].includes(action)
                ? { reason: values.get('reason') }
                : {}),
        });
      }}
    >
      <label>
        Engagement action
        <select
          className={field}
          value={action}
          onChange={(event) => setSelected(event.target.value)}
        >
          {options.map((value) => (
            <option key={value} value={value}>
              {label(value)}
            </option>
          ))}
        </select>
      </label>
      {action === 'RESCHEDULE' && <WindowFields />}
      {action === 'RECORD_OUTCOME' && (
        <label>
          Vendor-reported outcome
          <textarea
            className={field}
            name="outcome"
            required
            maxLength={1000}
          />
        </label>
      )}
      {['INTERRUPT', 'CANCEL'].includes(action) && (
        <label>
          Reason and containment decision
          <textarea className={field} name="reason" required maxLength={1000} />
        </label>
      )}
      <Button disabled={busy} type="submit">
        Apply engagement action
      </Button>
    </form>
  );
}
