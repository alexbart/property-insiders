import { Link } from 'react-router-dom';
import { handoverUiEnabled } from './InspectionHandoversPage';
import { EntitySelector, type EntityOption } from '@/components/ui/EntitySelector';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/features/auth/AuthContext';

const root = '/operations/inspections';
const templates = '/admin/inspection-templates';
async function findInspectionProperties(q: string) {
  const { data } = await apiClient.get<{ options: EntityOption[] }>(root + '/property-options', {
    params: { q },
  });
  return data.options;
}

const annexChecklist = [
  { key: 'doors-windows', label: 'Door and window system', required: true },
  { key: 'electrical', label: 'Electric appliances and accessories', required: true },
  { key: 'toilet', label: 'Toilet area and accessories', required: true },
  { key: 'walls-paint', label: 'Wall and state of paints', required: true },
  { key: 'floor-tiles', label: 'Floor area and tiles', required: true },
  { key: 'door-keys', label: 'Door keys', required: true },
  { key: 'veranda', label: 'Veranda', required: true },
  { key: 'other-comments', label: 'Other comments', required: false },
] satisfies Checklist[];
const field = 'block w-full rounded border border-gray-300 p-2';
const category = ['PLUMBING', 'ELECTRICAL', 'STRUCTURAL', 'SECURITY', 'OTHER'];
const label = (value: string) => value.toLowerCase().replace(/_/g, ' ');
const time = (value: string) =>
  new Date(value).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' });
const stamp = (value: FormDataEntryValue | null) => String(value) + ':00+03:00';
type Page<T> = { items: T[]; nextCursor: string | null };
type Timeline<T> = { items: T[]; nextRevision: number | null };
type Checklist = { key: string; label: string; required: boolean };
type Template = {
  id: string;
  title: string;
  templateKey: string;
  version: number;
  items: Checklist[];
};
type Finding = {
  id: string;
  itemKey: string;
  revision: number;
  condition: string;
  severity: string | null;
  summary: string;
  createdAt: string;
};
type Event = { revision: number; kind: string; createdAt: string };
type Inspection = {
  id: string;
  revision: number;
  propertyId: string;
  buildingId: string | null;
  unitId: string | null;
  assignmentId: string;
  status: string;
  startsAt: string;
  endsAt: string;
  template: Template;
  findings?: Finding[];
  allowedActions?: string[];
};
const emptyTimeline = { items: [], nextRevision: null };

function errorMessage(error: unknown) {
  return isAxiosError<{ error?: { message?: string } }>(error)
    ? (error.response?.data.error?.message ??
        'The inspection action could not be completed.')
    : 'The inspection action could not be completed.';
}
function BookingFields({
  assignmentId,
  propertyId,
}: {
  assignmentId?: string;
  propertyId?: string;
}) {
  const suggestions = useId();
  const [eligible, setEligible] = useState<
    Array<{ id: string; name: string | null; staffRole: string }>
  >([]);
  const [feedback, setFeedback] = useState('');
  return (
    <>
      <label>
        Inspector assignment ID
        <input
          className={field}
          name="assignmentId"
          list={suggestions}
          required
          defaultValue={assignmentId}
        />
      </label>
      <datalist id={suggestions}>
        {eligible.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name ?? label(item.staffRole)}
          </option>
        ))}
      </datalist>
      <label>
        Start (Nairobi)
        <input
          className={field}
          name="startsAt"
          type="datetime-local"
          required
        />
      </label>
      <label>
        End (Nairobi)
        <input className={field} name="endsAt" type="datetime-local" required />
      </label>
      <Button
        type="button"
        onClick={(event) => {
          const form = event.currentTarget.form;
          if (!form) return;
          const values = new FormData(form);
          const property = propertyId ?? values.get('propertyId');
          if (!property || !values.get('startsAt') || !values.get('endsAt')) {
            setFeedback(
              'Enter the property and schedule before finding inspectors.',
            );
            return;
          }
          void apiClient
            .get<{ items: typeof eligible }>(root + '/eligible-inspectors', {
              params: {
                propertyId: property,
                startsAt: stamp(values.get('startsAt')),
                endsAt: stamp(values.get('endsAt')),
              },
            })
            .then(({ data }) => {
              setEligible(data.items);
              setFeedback(
                data.items.length
                  ? 'Select an eligible inspector from the assignment field.'
                  : 'No inspectors cover this schedule.',
              );
            })
            .catch((failure: unknown) => {
              setEligible([]);
              setFeedback(errorMessage(failure));
            });
        }}
      >
        Find eligible inspectors
      </Button>
      {feedback && <p role="status">{feedback}</p>}
    </>
  );
}
const booking = (values: FormData) => ({
  assignmentId: values.get('assignmentId'),
  startsAt: stamp(values.get('startsAt')),
  endsAt: stamp(values.get('endsAt')),
});

export function InspectionsPage({initialRecordId}:{initialRecordId?:string|null} = {}) {
  const { hasPermission, hasRole } = useAuth();
  const scheduleAccess =
    hasPermission('inspection:schedule') &&
    (hasRole('ADMIN') || hasRole('PROPERTY_MANAGER'));
  const [rows, setRows] = useState<Page<Inspection>>({
    items: [],
    nextCursor: null,
  });
  const [versions, setVersions] = useState<Page<Template>>({
    items: [],
    nextCursor: null,
  });
  const [current, setCurrent] = useState<Inspection | null>(null);
  const [history, setHistory] = useState<Timeline<Event>>(emptyTimeline);
  const [findingHistory, setFindingHistory] =
    useState<Timeline<Finding>>(emptyTimeline);
  const [action, setAction] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [property, setProperty] = useState('');
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await task();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  async function list(cursor?: string) {
    const { data } = await apiClient.get<Page<Inspection>>(root, {
      params: { cursor, propertyId: property || undefined },
    });
    setRows((previous) =>
      cursor
        ? {
            items: [...previous.items, ...data.items],
            nextCursor: data.nextCursor,
          }
        : data,
    );
  }
  async function getTemplates(cursor?: string) {
    const { data } = await apiClient.get<Page<Template>>(root + '/templates', {
      params: { cursor },
    });
    setVersions((previous) =>
      cursor
        ? {
            items: [...previous.items, ...data.items],
            nextCursor: data.nextCursor,
          }
        : data,
    );
  }
  useEffect(() => {
    let active = true;
    setLoading(true);
    void apiClient
      .get<Page<Inspection>>(root, {
        params: { propertyId: property || undefined },
      })
      .then(({ data }) => {
        if (active) setRows(data);
      })
      .catch((failure: unknown) => {
        if (active) setError(errorMessage(failure));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [property]);
  async function open(id: string) {
    const [result, events, findings] = await Promise.all([
      apiClient.get<Inspection>(root + '/' + id),
      apiClient.get<Timeline<Event>>(root + '/' + id + '/history'),
      apiClient.get<Timeline<Finding>>(root + '/' + id + '/findings'),
    ]);
    setCurrent(result.data);
    setHistory(events.data);
    setFindingHistory(findings.data);
    setAction(
      result.data.allowedActions?.find(
        (value) => value !== 'FINDING' && value !== 'REFER',
      ) ?? '',
    );
  }
  function form(
    event: FormEvent<HTMLFormElement>,
    task: (values: FormData) => Promise<void>,
  ) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void run(() => task(values));
  }
  async function update(id: string, path: string, payload: object) {
    try {
      await apiClient.post(root + '/' + id + path, payload);
    } catch (failure) {
      if (isAxiosError(failure) && failure.response?.status === 409)
        await open(id);
      throw failure;
    }
    await open(id);
    await list();
    setNotice('Inspection updated.');
  }
  useEffect(() => {
    if (initialRecordId) void run(() => open(initialRecordId));
  }, [initialRecordId]);

  const allowed = current?.allowedActions ?? [];
  return (
    <main className="mx-auto max-w-5xl space-y-5">
      <h1 className="text-2xl font-semibold">Property inspections</h1>
      {handoverUiEnabled && <Link className="underline" to="/inspection-handovers">Annex 1 handovers</Link>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {scheduleAccess &&
        hasRole('ADMIN') &&
        hasPermission('inspection:template') && (
          <TemplateForm
            busy={busy}
            submit={(payload) =>
              void run(async () => {
                await apiClient.post(templates, payload);
                await getTemplates();
                setNotice('Checklist version published.');
              })
            }
          />
        )}
      {scheduleAccess && (
        <section className="space-y-3 rounded border p-4">
          <h2 className="text-lg font-semibold">Schedule an inspection</h2>
          {versions.items.length === 0 && (
            <Button
              disabled={busy}
              onClick={() => void run(() => getTemplates())}
            >
              Load checklist versions
            </Button>
          )}
          {versions.items.length > 0 && (
            <form
              className="space-y-3"
              onSubmit={(event) =>
                form(event, async (values) => {
                  const { data } = await apiClient.post<Inspection>(root, {
                    propertyId: values.get('propertyId'),
                    target: {
                      type: values.get('targetType'),
                      id: values.get('targetId'),
                    },
                    templateVersionId: values.get('templateVersionId'),
                    ...booking(values),
                    ...(values.get('replacesId')
                      ? { replacesId: values.get('replacesId') }
                      : {}),
                  });
                  await list();
                  await open(data.id);
                  setNotice('Inspection scheduled.');
                })
              }
            >
              <label>
                Property ID
                <input className={field} name="propertyId" required />
              </label>
              <label>
                Target type
                <select className={field} name="targetType">
                  <option value="PROPERTY">Property</option>
                  <option value="BUILDING">Building</option>
                  <option value="UNIT">Unit</option>
                </select>
              </label>
              <label>
                Target ID
                <input className={field} name="targetId" required />
              </label>
              <label>
                Checklist version
                <select
                  className={field}
                  name="templateVersionId"
                  required
                  defaultValue=""
                >
                  <option value="" disabled>
                    Select a published checklist
                  </option>
                  {versions.items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title} · {item.templateKey} · v{item.version}
                    </option>
                  ))}
                </select>
              </label>
              {versions.nextCursor && (
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(() =>
                      getTemplates(versions.nextCursor ?? undefined),
                    )
                  }
                >
                  More checklist versions
                </Button>
              )}
              <label>
                Cancelled inspection to replace (optional)
                <input className={field} name="replacesId" />
              </label>
              <BookingFields />
              <Button disabled={busy} type="submit">
                Schedule inspection
              </Button>
            </form>
          )}
        </section>
      )}
      <EntitySelector
        label="Filter by property"
        searchLabel="Search inspection properties"
        placeholder="All properties"
        controlClass={field}
        preload
        search={findInspectionProperties}
        value={property}
        onChange={(id) => {
          setProperty(id);
          setCurrent(null);
        }}
      />
      {loading ? (
        <p role="status">Loading inspections…</p>
      ) : rows.items.length === 0 ? (
        <p>No inspections found.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border" tabIndex={0} role="region" aria-label="Inspections table">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead className="border-b bg-gray-50 text-gray-800"><tr>
              <th scope="col" className="p-3">Inspection</th>
              <th scope="col" className="p-3">Status</th>
              <th scope="col" className="p-3">Start (EAT)</th>
              <th scope="col" className="p-3">End (EAT)</th>
            </tr></thead>
            <tbody className="divide-y">
              {rows.items.map(item => <tr key={item.id} className="align-top">
                <th scope="row" className="p-3">
                  <Button className="h-auto whitespace-normal px-0 text-left" variant="ghost" disabled={busy}
                    onClick={() => void run(() => open(item.id))}>{item.template.title}</Button>
                </th>
                <td className="p-3 capitalize">{label(item.status)}</td>
                <td className="whitespace-nowrap p-3"><time dateTime={item.startsAt}>{time(item.startsAt)}</time></td>
                <td className="whitespace-nowrap p-3"><time dateTime={item.endsAt}>{time(item.endsAt)}</time></td>
              </tr>)}
            </tbody>
          </table>
        </div>
      )}
      {rows.nextCursor && !loading && (
        <Button
          disabled={busy}
          onClick={() => void run(() => list(rows.nextCursor ?? undefined))}
        >
          More inspections
        </Button>
      )}
      {current && (
        <section
          className="space-y-4 rounded border p-4"
          aria-label="Inspection details"
        >
          <h2 className="text-lg font-semibold">
            {current.template.title} · v{current.template.version}
          </h2>
          {handoverUiEnabled && current.status === 'FINALISED' && current.unitId && current.template.templateKey === 'property-inspection-annex-1' &&
            <Link className="underline" to={'/inspection-handovers?inspection=' + current.id}>Prepare Annex 1 handover</Link>}

          <p>
            {label(current.status)} ·{' '}
            {current.unitId
              ? 'Unit ' + current.unitId
              : current.buildingId
                ? 'Building ' + current.buildingId
                : 'Property ' + current.propertyId}
          </p>
          <p>
            {time(current.startsAt)} to {time(current.endsAt)} (Nairobi)
          </p>
          <h3 className="font-semibold">Condition checklist</h3>
          <ul className="space-y-3">
            {current.template.items.map((item) => {
              const finding = current.findings?.find(
                (entry) => entry.itemKey === item.key,
              );
              return (
                <li key={item.key} className="rounded border p-3">
                  <p className="font-medium">
                    {item.label}
                    {item.required ? ' · required' : ''}
                  </p>
                  <p>
                    {finding
                      ? label(finding.condition) +
                        (finding.severity
                          ? ' · ' + label(finding.severity)
                          : '')
                      : 'Awaiting finding'}
                  </p>
                  {finding?.summary && <p>{finding.summary}</p>}
                  {allowed.includes('FINDING') && (
                    <FindingForm
                      key={item.key + ':' + (finding?.revision ?? '-')}
                      busy={busy}
                      finding={finding}
                      submit={(values) =>
                        void run(() =>
                          update(current.id, '/findings/' + item.key, {
                            expectedRevision: current.revision,
                            finding: values,
                          }),
                        )
                      }
                    />
                  )}
                  {allowed.includes('REFER') &&
                    finding?.condition === 'DEFECT' && (
                      <form
                        className="space-y-2"
                        onSubmit={(event) =>
                          form(event, async (values) => {
                            const { data } = await apiClient.post<{
                              requestId: string;
                            }>(root + '/' + current.id + '/referrals', {
                              expectedRevision: current.revision,
                              findingId: finding.id,
                              title: values.get('title'),
                              description: values.get('description'),
                              category: values.get('category'),
                            });
                            setNotice(
                              'Maintenance referral recorded. Request ' +
                                data.requestId,
                            );
                          })
                        }
                      >
                        <label>
                          Maintenance title
                          <input
                            className={field}
                            name="title"
                            required
                            minLength={3}
                            maxLength={150}
                          />
                        </label>
                        <label>
                          Approved maintenance summary
                          <textarea
                            className={field}
                            name="description"
                            required
                            minLength={5}
                            maxLength={4000}
                          />
                        </label>
                        <label>
                          Maintenance category
                          <select className={field} name="category">
                            {category.map((value) => (
                              <option key={value} value={value}>
                                {label(value)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <Button disabled={busy} type="submit">
                          Create maintenance referral
                        </Button>
                      </form>
                    )}
                </li>
              );
            })}
          </ul>
          {action && (
            <form
              key={current.id + ':' + current.revision + ':' + action}
              className="space-y-3"
              onSubmit={(event) =>
                form(event, (values) =>
                  update(current.id, '/actions', {
                    action,
                    expectedRevision: current.revision,
                    ...(action === 'RESCHEDULE'
                      ? booking(values)
                      : ['REWORK', 'CANCEL'].includes(action)
                        ? { reason: values.get('reason') }
                        : {}),
                  }),
                )
              }
            >
              <label>
                Inspection action
                <select
                  className={field}
                  value={action}
                  onChange={(event) => setAction(event.target.value)}
                >
                  {allowed
                    .filter((value) => !['FINDING', 'REFER'].includes(value))
                    .map((value) => (
                      <option key={value} value={value}>
                        {label(value)}
                      </option>
                    ))}
                </select>
              </label>
              {action === 'RESCHEDULE' && (
                <BookingFields
                  assignmentId={current.assignmentId}
                  propertyId={current.propertyId}
                />
              )}
              {['REWORK', 'CANCEL'].includes(action) && (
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
              <Button disabled={busy} type="submit">
                Apply inspection action
              </Button>
            </form>
          )}
          <h3 className="font-semibold">Finding revisions</h3>
          <ul>
            {findingHistory.items.map((entry) => (
              <li key={entry.id}>
                {entry.itemKey} · {label(entry.condition)} · {entry.summary}
              </li>
            ))}
          </ul>
          {findingHistory.nextRevision !== null && (
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const { data } = await apiClient.get<Timeline<Finding>>(
                    root + '/' + current.id + '/findings',
                    { params: { afterRevision: findingHistory.nextRevision } },
                  );
                  setFindingHistory({
                    items: [...findingHistory.items, ...data.items],
                    nextRevision: data.nextRevision,
                  });
                })
              }
            >
              More finding revisions
            </Button>
          )}
          <h3 className="font-semibold">Inspection history</h3>
          <ul>
            {history.items.map((entry) => (
              <li key={entry.revision}>
                {time(entry.createdAt)} · {label(entry.kind)}
              </li>
            ))}
          </ul>
          {history.nextRevision !== null && (
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const { data } = await apiClient.get<Timeline<Event>>(
                    root + '/' + current.id + '/history',
                    { params: { afterRevision: history.nextRevision } },
                  );
                  setHistory({
                    items: [...history.items, ...data.items],
                    nextRevision: data.nextRevision,
                  });
                })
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

function TemplateForm({
  busy,
  submit,
}: {
  busy: boolean;
  submit: (payload: object) => void;
}) {
  const [key, setKey] = useState('');
  const [version, setVersion] = useState('');
  const [title, setTitle] = useState('');
  const [items, setItems] = useState<Checklist[]>([
    { key: '', label: '', required: true },
  ]);
  const replace = (index: number, update: Partial<Checklist>) =>
    setItems((previous) =>
      previous.map((item, i) => (i === index ? { ...item, ...update } : item)),
    );
  return (
    <form
      className="space-y-3 rounded border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        submit({
          templateKey: values.get('templateKey'),
          version: Number(values.get('version')),
          title: values.get('title'),
          items,
        });
      }}
    >
      <h2 className="text-lg font-semibold">Publish a checklist version</h2>
      <Button type="button" variant="outline" disabled={busy} onClick={() => {
        setKey('property-inspection-annex-1');
        setVersion('1');
        setTitle('Annex 1 · Premises condition');
        setItems(annexChecklist);
      }}>
        Load Annex 1 checklist
      </Button>
      <label>
        Template key
        <input
          className={field}
          name="templateKey"
          value={key}
          onChange={(event) => setKey(event.target.value)}
          required
          pattern="[A-Za-z0-9_-]{1,64}"
        />
      </label>
      <label>
        Version
        <input
          className={field}
          name="version"
          value={version}
          onChange={(event) => setVersion(event.target.value)}
          type="number"
          required
          min="1"
        />
      </label>
      <label>
        Title
        <input
          className={field}
          name="title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          required
          minLength={2}
          maxLength={150}
        />
      </label>
      {items.map((item, index) => (
        <fieldset key={index} className="space-y-2 rounded border p-3">
          <legend>Checklist item {index + 1}</legend>
          <label>
            Item key
            <input
              className={field}
              required
              pattern="[A-Za-z0-9_-]{1,64}"
              value={item.key}
              onChange={(event) => replace(index, { key: event.target.value })}
            />
          </label>
          <label>
            Item label
            <input
              className={field}
              required
              maxLength={200}
              value={item.label}
              onChange={(event) =>
                replace(index, { label: event.target.value })
              }
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={item.required}
              onChange={(event) =>
                replace(index, { required: event.target.checked })
              }
            />{' '}
            Required
          </label>
          {items.length > 1 && (
            <Button
              type="button"
              onClick={() =>
                setItems((previous) => previous.filter((_, i) => i !== index))
              }
            >
              Remove item
            </Button>
          )}
        </fieldset>
      ))}
      {items.length < 50 && (
        <Button
          type="button"
          onClick={() =>
            setItems((previous) => [
              ...previous,
              { key: '', label: '', required: true },
            ])
          }
        >
          Add checklist item
        </Button>
      )}
      <Button disabled={busy} type="submit">
        Publish checklist
      </Button>
    </form>
  );
}
function FindingForm({
  busy,
  finding,
  submit,
}: {
  busy: boolean;
  finding: Finding | undefined;
  submit: (payload: object) => void;
}) {
  const [condition, setCondition] = useState(
    finding?.condition ?? 'SATISFACTORY',
  );
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        submit({
          condition,
          summary: values.get('summary'),
          ...(condition === 'DEFECT'
            ? { severity: values.get('severity') }
            : {}),
          ...(values.get('evidenceReference')
            ? { evidenceReference: values.get('evidenceReference') }
            : {}),
        });
      }}
    >
      <label>
        Condition
        <select
          className={field}
          value={condition}
          onChange={(event) => setCondition(event.target.value)}
        >
          {['SATISFACTORY', 'DEFECT', 'NOT_APPLICABLE'].map((value) => (
            <option key={value} value={value}>
              {label(value)}
            </option>
          ))}
        </select>
      </label>
      {condition === 'DEFECT' && (
        <label>
          Severity
          <select
            className={field}
            name="severity"
            defaultValue={finding?.severity ?? 'LOW'}
          >
            {['LOW', 'MEDIUM', 'HIGH', 'URGENT'].map((value) => (
              <option key={value} value={value}>
                {label(value)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {condition === 'NOT_APPLICABLE' ? 'Reason' : 'Observation'}
        <textarea
          className={field}
          name="summary"
          required={condition !== 'SATISFACTORY'}
          maxLength={1000}
          defaultValue={finding?.summary}
        />
      </label>
      <label>
        Protected evidence reference (optional)
        <input className={field} name="evidenceReference" maxLength={200} />
      </label>
      <Button disabled={busy} type="submit">
        Save finding
      </Button>
    </form>
  );
}
