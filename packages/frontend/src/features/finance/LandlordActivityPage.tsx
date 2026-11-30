import { useEffect, useState, type FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { apiClient } from '@/lib/api';
import { useAuth } from '@/features/auth/AuthContext';

const root = '/landlord/finance/properties';
const field = 'block w-full rounded border px-2 py-1';
const labels: Record<string, string> = {
  RENT_BILLED: 'Rent billed',
  RENT_ADJUSTMENTS: 'Signed rent adjustments',
  RENT_ALLOCATED: 'Rent allocated to obligations',
  RENT_OUTSTANDING: 'Outstanding rent principal',
  RENT_OVERDUE: 'Valid overdue rent principal',
};
type Option = {
  property: { id: string; name: string; reference: string };
  startDate: string;
  endDate: string;
  fields: string[];
  dashboard: boolean;
  statements: boolean;
  export: boolean;
};
type Activity = {
  label: string;
  property: { name: string; reference: string };
  startDate: string;
  endDate: string;
  recordedThrough: string;
  attributionRecordedThrough: string;
  amounts: Record<string, string>;
  currency: string;
};
type RequestParams = {
  startDate: string;
  endDate: string;
  fields: string;
  mode: string;
  recordedThrough?: string;
};
function errorText(error: unknown) {
  return isAxiosError<{ error?: { message?: string } }>(error)
    ? (error.response?.data?.error?.message ??
        'Financial activity is unavailable.')
    : 'Financial activity is unavailable.';
}

// Navigation is controlled by the authenticated server endpoint, which is absent when disabled.
export function LandlordActivityLink() {
  const { user } = useAuth();
  const [visibility, setVisibility] = useState<string>();
  const landlord = user?.roles.includes('LANDLORD') === true;
  const userId = user?.id;
  useEffect(() => {
    if (!landlord || !userId) return;
    const abort = new AbortController();
    void apiClient
      .get<{ rows: Option[] }>(root, { signal: abort.signal })
      .then(({ data }) => {
        if (!abort.signal.aborted && data.rows.length) setVisibility(userId);
      })
      .catch(() => undefined);
    return () => abort.abort();
  }, [landlord, userId]);
  if (!landlord || !userId || visibility !== userId) return null;
  return (
    <Link className="block px-5 py-2 text-sm underline" to="/landlord/finance">
      Financial activity
    </Link>
  );
}

export function LandlordActivityPage() {
  const { user } = useAuth();
  const landlord = user?.roles.includes('LANDLORD') === true;
  const [options, setOptions] = useState<Option[]>();
  const [selected, setSelected] = useState('');
  const [mode, setMode] = useState('AS_KNOWN_AT_TIME');
  const [view, setView] = useState('statement');
  const [report, setReport] = useState<Activity>();
  const [submitted, setSubmitted] = useState<{
    propertyId: string;
    params: RequestParams;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const choice = selected !== '' ? options?.[Number(selected)] : undefined;
  useEffect(() => {
    if (!landlord) return;
    const abort = new AbortController();
    setOptions(undefined);
    setReport(undefined);
    setSubmitted(undefined);
    setSelected('');
    setError('');
    void apiClient
      .get<{ rows: Option[] }>(root, { signal: abort.signal })
      .then(({ data }) => {
        if (!abort.signal.aborted) setOptions(data.rows);
      })
      .catch((reason: unknown) => {
        if (!abort.signal.aborted) setError(errorText(reason));
      });
    return () => abort.abort();
  }, [landlord, user?.id]);
  async function run(job: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await job();
    } catch (reason) {
      setError(errorText(reason));
      setReport(undefined);
      setSubmitted(undefined);
    } finally {
      setBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!choice) return;
    const data = new FormData(event.currentTarget);
    const recorded = data.get('recordedThrough');
    const params: RequestParams = {
      startDate: String(data.get('startDate')),
      endDate: String(data.get('endDate')),
      fields: data.getAll('fields').join(','),
      mode,
      ...(typeof recorded === 'string' && recorded
        ? { recordedThrough: recorded + ':00+03:00' }
        : {}),
    };
    if (!params.fields) {
      setError('Select at least one financial field.');
      return;
    }
    setReport(undefined);
    setSubmitted(undefined);
    void run(async () => {
      const response = await apiClient.get<Activity>(
        root + '/' + encodeURIComponent(choice.property.id) + '/' + view,
        { params },
      );
      setReport(response.data);
      setSubmitted({
        propertyId: choice.property.id,
        params: { ...params, recordedThrough: response.data.recordedThrough },
      });
    });
  }
  function download() {
    if (!choice?.export || !submitted) return;
    void run(async () => {
      const { data } = await apiClient.get<Blob>(
        root + '/' + encodeURIComponent(submitted.propertyId) + '/export',
        { params: submitted.params, responseType: 'blob' },
      );
      const url = URL.createObjectURL(data);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'entitled-period-activity.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    });
  }
  if (!landlord) return <p>Financial activity is unavailable.</p>;
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">
        Entitled-period financial activity
      </h1>
      <p>
        Shows rent activity on obligations within the selected period. Inherited
        opening balances are excluded.
      </p>
      {error && <p role="alert">{error}</p>}
      {!options && !error && <p role="status">Loading entitled properties…</p>}
      {options && options.length === 0 && (
        <p>No entitled properties are available.</p>
      )}
      {options && options.length > 0 && (
        <label>
          Property and permitted period
          <select
            className={field}
            value={selected}
            disabled={busy}
            onChange={(event) => {
              setSelected(event.target.value);
              const next = options[Number(event.target.value)];
              setView(next?.statements ? 'statement' : 'dashboard');
              setReport(undefined);
              setSubmitted(undefined);
              setMode('AS_KNOWN_AT_TIME');
            }}
          >
            <option value="">Select a property</option>
            {options.map((option, index) => (
              <option key={option.property.id + '-' + index} value={index}>
                {option.property.name} · {option.startDate} to {option.endDate}
              </option>
            ))}
          </select>
        </label>
      )}
      {choice && (
        <form className="space-y-3" key={selected} onSubmit={submit}>
          <div className="grid gap-3 sm:grid-cols-3">
            <label>
              Report
              <select
                className={field}
                value={view}
                onChange={(event) => setView(event.target.value)}
              >
                {choice.statements && (
                  <option value="statement">Statement</option>
                )}
                {choice.dashboard && (
                  <option value="dashboard">Dashboard</option>
                )}
              </select>
            </label>
            <label>
              Start date
              <input
                type="date"
                className={field}
                name="startDate"
                min={choice.startDate}
                max={choice.endDate}
                defaultValue={choice.startDate}
                required
              />
            </label>
            <label>
              End date
              <input
                type="date"
                className={field}
                name="endDate"
                min={choice.startDate}
                max={choice.endDate}
                defaultValue={choice.endDate}
                required
              />
            </label>
            <label>
              Historical mode
              <select
                className={field}
                value={mode}
                onChange={(event) => setMode(event.target.value)}
              >
                <option value="AS_KNOWN_AT_TIME">As known at the time</option>
                <option value="RESTATED_AS_OF_RECORDED_THROUGH">
                  Restated
                </option>
              </select>
            </label>
            {mode === 'RESTATED_AS_OF_RECORDED_THROUGH' && (
              <label>
                Recorded through (Nairobi time)
                <input
                  className={field}
                  type="datetime-local"
                  name="recordedThrough"
                  required
                />
              </label>
            )}
          </div>
          <fieldset>
            <legend>Financial fields</legend>
            {choice.fields.map((name) => (
              <label className="mr-4 inline-block" key={name}>
                <input
                  type="checkbox"
                  name="fields"
                  value={name}
                  defaultChecked
                />{' '}
                {labels[name] ?? name}
              </label>
            ))}
          </fieldset>
          <Button type="submit" disabled={busy}>
            Run report
          </Button>
        </form>
      )}
      {busy && <p role="status">Checking entitlement and loading activity…</p>}
      {report && (
        <section className="space-y-2 rounded border p-4">
          <h2 className="font-semibold">
            {report.property.name} · {report.property.reference}
          </h2>
          <p>
            {report.startDate} to {report.endDate}
          </p>
          <p>
            Ledger recorded through {report.recordedThrough}. Attribution
            recorded through {report.attributionRecordedThrough}.
          </p>
          <dl className="grid gap-2 sm:grid-cols-2">
            {Object.entries(report.amounts).map(([key, value]) => (
              <div className="rounded border p-2" key={key}>
                <dt>{labels[key] ?? key}</dt>
                <dd>
                  {report.currency} {value}
                </dd>
              </div>
            ))}
          </dl>
          {choice?.export && (
            <Button type="button" disabled={busy} onClick={download}>
              Download CSV
            </Button>
          )}
        </section>
      )}
    </section>
  );
}
