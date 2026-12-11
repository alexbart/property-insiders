import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { apiClient } from '@/lib/api';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { usePropertyOptions } from '@/features/properties/usePropertyOptions';

type Actor = { fullName: string | null; email: string };
type Unit = { id: string; reference: string; name: string | null };
type PropertyPage = {
  property: { id: string; reference: string; name: string }; admin: boolean; userId: string;
  items: Unit[]; next: string | null;
};
type Correction = {
  id: string; previousLitres: number; proposedLitres: number; reason: string;
  proposedById: string; proposedBy: Actor; proposedAt: string; decision: 'APPROVED' | 'REJECTED' | null;
  decidedBy: Actor | null; decidedAt: string | null; decisionReason: string | null;
};
type Reading = {
  id: string; readingOn: string; month: string; litres: number; effectiveLitres: number; note: string | null;
  recordedBy: Actor; recordedAt: string; corrections: Correction[];
  preview: { from: string; to: string; usageLitres: number | null; status: 'CORRECTION_PENDING' | 'MISSING_PERIOD_READING' | 'USAGE_ONLY' };
};
type Meter = {
  id: string; serial: string; assignedOn: string; openingLitres: number; retiredOn: string | null;
  closingLitres: number | null; readings: Reading[];
};
type Submit = (event: FormEvent<HTMLFormElement>, path: string) => void;

const field = 'block w-full rounded-md border border-slate-400 bg-white px-3 py-2 text-slate-900';
const panel = 'space-y-4 rounded-lg border border-slate-300 bg-white p-4 text-slate-900';
const number = new Intl.NumberFormat('en-KE', { maximumFractionDigits: 3 });
const dateTime = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' });
const displayDay = (value: string) => value.slice(0, 10);
const volume = (litres: number) => number.format(litres / 1000) + ' m³';
const actor = (record: Actor) => record.fullName ?? record.email;
const errorMessage = (e: unknown) => {
  const failure = e as { response?: { status?: number; data?: { error?: { message?: string } } }; message?: string } | null | undefined;
  return failure?.response?.status === 404
    ? 'Water meters are unavailable for this property or on this deployment.'
    : failure?.response?.data?.error?.message ?? failure?.message ?? 'The water meter request failed.';
};
export const showWaterMeterLinks = import.meta.env.VITE_HOSTED_UAT === 'true' || import.meta.env.DEV;

export function WaterMeterPropertiesPage() {
  const { options, loading, error, retry } = usePropertyOptions(showWaterMeterLinks);
  const [propertyId, setPropertyId] = useState('');

  return <main className="space-y-4">
    <Link className="underline" to="/maintenance">Back to maintenance</Link>
    <h1 className="text-2xl font-bold">Water meters</h1>
    {!showWaterMeterLinks ? <p>Water meters are unavailable on this deployment.</p> : (
      <section className={panel} aria-label="Open a water meter register">
        <Entry label="Property">
          <select className={field} value={propertyId} disabled={loading || error}
            onChange={event => setPropertyId(event.target.value)}>
            <option value="">{loading ? 'Loading properties…' : 'Choose a property'}</option>
            {options.map(({ id, name, reference }) => <option key={id} value={id}>{name} ({reference})</option>)}
          </select>
        </Entry>
        {error && <p role="alert">Property options could not be loaded.{' '}
          <button type="button" onClick={retry} className="underline">Retry property lookup</button>
        </p>}
        {!loading && !error && options.length === 0 && <p>No properties are available.</p>}
        {propertyId && <Link className="font-semibold underline" to={'/water-meters/' + encodeURIComponent(propertyId)}>
          Open meter register
        </Link>}
      </section>
    )}
  </main>;
}

function Entry({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm font-medium">{label}{children}</label>;
}
function Quantity({ name }: { name: string }) {
  return <input className={field} name={name} required inputMode="decimal" pattern="[0-9]{1,7}(\.[0-9]{1,3})?" />;
}
function Reason() {
  return <textarea className={field} name="reason" required maxLength={500} rows={2} />;
}

function ReadingHistory({ meter, meterUrl, admin, userId, busy, submit }: {
  meter: Meter; meterUrl: string; admin: boolean; userId: string; busy: boolean; submit: Submit;
}) {
  if (!meter.readings.length) return <p className="text-sm">No monthly readings captured.</p>;
  return <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={'Readings for ' + meter.serial}>
    <table className="w-full min-w-[48rem] border-collapse text-left text-sm">
      <thead className="border-b bg-slate-100"><tr>
        <th scope="col" className="p-2">Reading date</th>
        <th scope="col" className="p-2">Original</th>
        <th scope="col" className="p-2">Accepted</th>
        <th scope="col" className="p-2">Recorded by</th>
        <th scope="col" className="p-2">Corrections</th>
      </tr></thead>
      <tbody>{meter.readings.map(reading => {
        const correctionUrl = meterUrl + '/readings/' + reading.id + '/corrections';
        const pending = reading.corrections.some(correction => !correction.decision);
        return <tr key={reading.id} className="border-b align-top">
          <th scope="row" className="p-2 font-medium">{displayDay(reading.readingOn)}
            {reading.note && <p className="max-w-36 break-words font-normal">{reading.note}</p>}
          </th>
          <td className="p-2">{volume(reading.litres)}</td>
          <td className="p-2">{volume(reading.effectiveLitres)}</td>
          <td className="p-2">{actor(reading.recordedBy)}
            <span className="block text-xs">{dateTime.format(new Date(reading.recordedAt))} EAT</span>
          </td>
          <td className="space-y-2 p-2">
            {reading.corrections.map(correction => <div key={correction.id} className="max-w-md space-y-1 rounded border p-2">
              <p><strong>{correction.decision ?? 'Pending review'}</strong> · {volume(correction.previousLitres)} → {volume(correction.proposedLitres)}</p>
              <p className="break-words">{actor(correction.proposedBy)} · {dateTime.format(new Date(correction.proposedAt))} EAT · {correction.reason}</p>
              {correction.decidedBy && correction.decidedAt && <p className="break-words">{actor(correction.decidedBy)} · {dateTime.format(new Date(correction.decidedAt))} EAT · {correction.decisionReason}</p>}
              {!correction.decision && admin && correction.proposedById !== userId && <form className="space-y-2" onSubmit={event => submit(event, correctionUrl + '/' + correction.id + '/decision')}>
                <Entry label="Decision"><select name="decision" className={field}><option value="APPROVED">Approve</option><option value="REJECTED">Reject</option></select></Entry>
                <Entry label="Review reason"><Reason /></Entry>
                <Button type="submit" disabled={busy}>Record decision</Button>
              </form>}
            </div>)}
            {!pending && <details><summary className="cursor-pointer underline">Propose correction</summary>
              <form className="mt-2 max-w-sm space-y-2" onSubmit={event => submit(event, correctionUrl)}>
                <Entry label="Correct cumulative reading (m³)"><Quantity name="reading" /></Entry>
                <Entry label="Correction reason"><Reason /></Entry>
                <Button type="submit" disabled={busy}>Submit correction</Button>
              </form>
            </details>}
          </td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

function MeterCard({ meter, unitUrl, admin, userId, busy, submit }: {
  meter: Meter; unitUrl: string; admin: boolean; userId: string; busy: boolean; submit: Submit;
}) {
  const url = unitUrl + '/meters/' + meter.id;
  return <article className={panel}>
    <header>
      <h2 className="text-lg font-semibold">Meter {meter.serial}</h2>
      <p className="text-sm">Assigned {displayDay(meter.assignedOn)} · Opening {volume(meter.openingLitres)}</p>
      {meter.retiredOn && meter.closingLitres !== null && <p className="text-sm">Retired {displayDay(meter.retiredOn)} · Closing {volume(meter.closingLitres)}</p>}
    </header>
    <form className="grid items-end gap-2 sm:grid-cols-2 lg:grid-cols-4" onSubmit={event => submit(event, url + '/readings')}>
      <Entry label="Reading date"><input type="date" className={field} name="readingOn" required min={displayDay(meter.assignedOn)}
        {...(meter.retiredOn ? { max: displayDay(meter.retiredOn) } : {})} /></Entry>
      <Entry label="Cumulative reading (m³)"><Quantity name="reading" /></Entry>
      <Entry label="Note (optional)"><input className={field} name="note" maxLength={500} /></Entry>
      <Button type="submit" disabled={busy}>Record monthly reading</Button>
    </form>
    <ReadingHistory {...{ meter, admin, userId, busy, submit }} meterUrl={url} />
    {admin && !meter.retiredOn && <details><summary className="cursor-pointer underline">Retire meter</summary>
      <form className="mt-2 max-w-md space-y-2" onSubmit={event => submit(event, url + '/retire')}>
        <Entry label="Retirement date"><input type="date" name="retiredOn" className={field} required min={displayDay(meter.assignedOn)} /></Entry>
        <Entry label="Closing reading (m³)"><Quantity name="closing" /></Entry>
        <Entry label="Retirement reason"><Reason /></Entry>
        <Button type="submit" disabled={busy}>Retire meter</Button>
      </form>
    </details>}
  </article>;
}

function BillingPreview({ meters }: { meters: Meter[] }) {
  return <section className={panel} aria-labelledby="water-billing-preview">
    <h2 id="water-billing-preview" className="text-lg font-semibold">Billing preview</h2>
    <p className="text-sm">Measured usage only. Tariffs, vacant usage, and lease handovers still need rules. This preview creates no charges.</p>
    {!meters.some(meter => meter.readings.length) ? <p>No usage to preview.</p> :
      <div className="overflow-x-auto"><table className="w-full min-w-[32rem] text-left text-sm">
        <thead className="border-b bg-slate-100"><tr><th scope="col" className="p-2">Meter</th><th scope="col" className="p-2">Reading interval</th>
          <th scope="col" className="p-2">Measured usage</th></tr></thead>
        <tbody>{meters.flatMap(meter => meter.readings.map(reading => (
          <tr key={reading.id} className="border-b">
            <th scope="row" className="p-2 font-medium">{meter.serial}</th>
            <td className="p-2">{reading.preview.from} to {reading.preview.to}</td>
            <td className="p-2">{reading.preview.usageLitres !== null ? volume(reading.preview.usageLitres) : (
              reading.preview.status === 'CORRECTION_PENDING' ? 'Correction pending' : 'Previous monthly reading missing'
            )}</td>
          </tr>
        )))}</tbody>
      </table></div>}
  </section>;
}

export function WaterMetersPage() {
  const { propertyId } = useParams();
  const [params, setParams] = useSearchParams();
  const unitId = params.get('unit') ?? '';
  const base = '/water-meters/properties/' + encodeURIComponent(propertyId ?? '');
  const unitUrl = base + '/units/' + encodeURIComponent(unitId);
  const [model, setModel] = useState<PropertyPage>();
  const [history, setHistory] = useState<{ unitId: string; meters: Meter[] }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    setModel(undefined);
    setError('');
    void apiClient.get<PropertyPage>(base).then(({ data }) => { if (active) setModel(data); })
      .catch((cause: unknown) => { if (active) setError(errorMessage(cause)); });
    return () => { active = false; };
  }, [base]);

  useEffect(() => {
    if (!unitId) return;
    let active = true;
    setHistory(undefined);
    void apiClient.get<{ meters: Meter[] }>(unitUrl).then(({ data }) => {
      if (active) setHistory({ unitId, meters: data.meters });
    }).catch((cause: unknown) => { if (active) setError(errorMessage(cause)); });
    return () => { active = false; };
  }, [unitId, unitUrl]);

  async function more() {
    if (!model?.next) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await apiClient.get<PropertyPage>(base, { params: { after: model.next } });
      setModel({ ...data, items: [...model.items, ...data.items] });
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }

  const submit: Submit = (event, url) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries([...new FormData(form)].filter(([, value]) => value !== ''));
    setBusy(true);
    setError('');
    setNotice('');
    void (async () => {
      try {
        await apiClient.post(url, values);
        form.reset();
        setNotice('Saved.');
        const { data } = await apiClient.get<{ meters: Meter[] }>(unitUrl);
        setHistory({ unitId, meters: data.meters });
      } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
    })();
  };

  const meters = history?.unitId === unitId ? history.meters : undefined;
  return <main className="space-y-4">
    {model && <Link className="underline" to={model.admin ? '/properties/' + propertyId : '/assigned-properties/' + propertyId}>Back to property</Link>}
    <h1 className="text-2xl font-bold">Water meters</h1>
    {model && <p>{model.property.name} · {model.property.reference}</p>}
    {error && <Alert variant="danger">{error}</Alert>}
    {notice && <p role="status">{notice}</p>}
    {!model && !error && <p role="status">Loading property…</p>}
    {model && <div className="flex flex-wrap items-end gap-2">
      <Entry label="Unit"><select className={field} value={unitId} disabled={busy} onChange={event => {
        setError(''); setNotice(''); setParams(event.target.value ? { unit: event.target.value } : {});
      }}><option value="">Choose a unit</option>
        {unitId && !model.items.some(unit => unit.id === unitId) && <option value={unitId}>Selected unit</option>}
        {model.items.map(unit => <option key={unit.id} value={unit.id}>{unit.reference}{unit.name && ' · ' + unit.name}</option>)}
      </select></Entry>
      {model.next && <Button type="button" disabled={busy} onClick={() => void more()}>More units</Button>}
    </div>}
    {model && unitId && !meters && !error && <p role="status">Loading water readings…</p>}
    {model && meters && <>
      {model.admin && !meters.some(meter => !meter.retiredOn) && <form className={panel} onSubmit={event => submit(event, unitUrl + '/meters')}>
        <h2 className="text-lg font-semibold">Assign a meter</h2>
        <div className="grid gap-2 sm:grid-cols-3">
          <Entry label="Meter serial"><input name="serial" className={field} required maxLength={80} /></Entry>
          <Entry label="Assignment date"><input name="assignedOn" type="date" className={field} required /></Entry>
          <Entry label="Opening reading (m³)"><Quantity name="opening" /></Entry>
        </div>
        <Button type="submit" disabled={busy}>Assign meter</Button>
      </form>}
      {!meters.length && !model.admin && <p>No meter assigned to this unit.</p>}
      {meters.map(meter => <MeterCard key={meter.id} {...{ meter, unitUrl, busy, submit }} admin={model.admin} userId={model.userId} />)}
      <BillingPreview meters={meters} />
    </>}
  </main>;
}
