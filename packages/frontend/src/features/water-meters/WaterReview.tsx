import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';

type Actor = { fullName: string | null; email: string };
export type HandoverLease = {
  id: string; reference: string; startDate: string; moveInDate: string | null;
  endDate: string | null; actualEndDate: string | null;
};
export type Submission = {
  id: string; meterId: string; readingOn: string; litres: number; kind: string;
  leaseId: string | null; note: string | null; submittedById: string; submittedAt: string; submittedBy: Actor;
  decision: 'APPROVED' | 'REJECTED' | null; reviewedAt: string | null; reviewedBy: Actor | null; reviewReason: string | null;
};
export type Rate = {
  id: string; effectiveFrom: string; minorPerM3: number; reason: string; changedAt: string; changedBy: Actor;
};
type Submit = (event: FormEvent<HTMLFormElement>, path: string) => void;

const field = 'block w-full rounded-md border border-slate-400 bg-white px-3 py-2 text-slate-900';
const dateTime = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' });
const money = new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES', currencyDisplay: 'code' });
export const waterMoney = (minor: number) => money.format(minor / 100);
export const readingKind = (kind: string) => kind === 'MOVE_IN' ? 'Move-in' : kind === 'MOVE_OUT' ? 'Move-out' : 'Monthly';
const actor = (record: Actor) => record.fullName ?? record.email;
const onDay = (value: string) => value.slice(0, 10);
const waterDateTime = (value: string) => dateTime.format(new Date(value)) + ' EAT';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm font-medium">{label}{children}</label>;
}

export async function prepareMeterPhoto(file: File) {
  if (!file.size || file.size > 15 * 1024 * 1024) throw new Error('Choose a meter photo up to 15 MB.');
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('Choose a readable meter photo.');
  });
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('This browser could not prepare the meter photo.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let data = canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
    if (!data || data.length > 900000) data = canvas.toDataURL('image/jpeg', 0.6).split(',')[1];
    if (!data || data.length > 900000) throw new Error('Choose a smaller meter photo.');
    return data;
  } finally {
    bitmap.close();
  }
}

export function SubmitWaterReading({ url, leases, busy, submit }: {
  url: string; leases: HandoverLease[]; busy: boolean; submit: Submit;
}) {
  const [kind, setKind] = useState('MONTHLY');
  const candidates = leases.filter(lease => kind !== 'MOVE_OUT' || lease.actualEndDate || lease.endDate);
  return <form className="space-y-3 rounded-lg border p-4" onSubmit={event => submit(event, url)}>
    <h3 className="font-semibold">Submit a reading</h3>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Reading type"><select name="kind" className={field} value={kind} onChange={event => setKind(event.target.value)}>
        <option value="MONTHLY">Monthly</option>
        <option value="MOVE_IN">Move-in</option>
        <option value="MOVE_OUT">Move-out</option>
      </select></Field>
      {kind !== 'MONTHLY' && <Field label="Lease">
        <select key={kind} name="leaseId" className={field} defaultValue="" required>
          <option value="">Choose a lease</option>
          {candidates.map(lease => {
            const boundary = kind === 'MOVE_IN' ? lease.moveInDate ?? lease.startDate : lease.actualEndDate ?? lease.endDate;
            return <option key={lease.id} value={lease.id}>{lease.reference} · {boundary && onDay(boundary)}</option>;
          })}
        </select>
      </Field>}
      <Field label="Reading date"><input name="readingOn" type="date" required className={field} /></Field>
      <Field label="Cumulative reading (m³)"><input name="reading" className={field} required inputMode="decimal" pattern="[0-9]{1,7}(\.[0-9]{1,3})?" /></Field>
      <Field label="Meter photo"><input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required className={field} /></Field>
      <Field label="Note (optional)"><input name="note" maxLength={500} className={field} /></Field>
    </div>
    <Button type="submit" disabled={busy}>Submit for review</Button>
  </form>;
}

function MeterPhoto({ path }: { path: string }) {
  const [image, setImage] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => () => { if (image) URL.revokeObjectURL(image); }, [image]);

  async function open() {
    setLoading(true);
    setError(false);
    try {
      const { data } = await apiClient.get<Blob>(path, { responseType: 'blob' });
      setImage(URL.createObjectURL(data));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return image ? <>
    <img alt="Submitted water meter display" src={image} className="max-h-44 max-w-48 rounded" />
    <button type="button" className="underline" onClick={() => setImage('')}>Close photo</button>
  </> : <>
    <button type="button" className="underline" disabled={loading} onClick={() => void open()}>View photo</button>
    {error && <p role="alert">Photo could not be loaded.</p>}
  </>;
}

export function WaterReadingReviews({ rows, leases, url, busy, canReview, userId, submit }: {
  rows: Submission[]; leases: HandoverLease[]; url: string; busy: boolean;
  canReview: boolean; userId: string; submit: Submit;
}) {
  if (!rows.length) return <p>No photographed readings submitted.</p>;
  const references = new Map(leases.map(row => [row.id, row.reference]));
  return <div role="region" aria-label="Submitted readings" tabIndex={0} className="overflow-x-auto rounded-lg border">
    <table className="w-full min-w-[46rem] text-left text-sm">
      <thead className="border-b bg-slate-100"><tr>
        <th scope="col" className="p-2">Reading</th><th scope="col" className="p-2">Submitted by</th>
        <th scope="col" className="p-2">Evidence</th><th scope="col" className="p-2">Review</th>
      </tr></thead>
      <tbody className="divide-y">{rows.map(row => {
        const path = url + '/' + encodeURIComponent(row.id);
        return <tr key={row.id} className="align-top">
          <th scope="row" className="p-2 font-medium">
            {onDay(row.readingOn)} · {readingKind(row.kind)} · {row.litres / 1000} m³
            {row.leaseId && <span className="block">{references.get(row.leaseId) ?? 'Lease handover'}</span>}
            {row.note && <p className="break-words font-normal">{row.note}</p>}
          </th>
          <td className="p-2">{actor(row.submittedBy)}<time dateTime={row.submittedAt} className="block">{waterDateTime(row.submittedAt)}</time></td>
          <td className="p-2"><MeterPhoto path={path + '/photo'} /></td>
          <td className="space-y-2 p-2">
            <strong>{row.decision ?? 'Pending review'}</strong>
            {row.reviewedBy && row.reviewedAt && <p>{actor(row.reviewedBy)} · {waterDateTime(row.reviewedAt)} · {row.reviewReason}</p>}
            {!row.decision && canReview && row.submittedById !== userId &&
              <form className="space-y-2" onSubmit={event => submit(event, path + '/decision')}>
                <Field label="Review decision"><select name="decision" className={field}>
                  <option value="APPROVED">Approve</option><option value="REJECTED">Reject</option>
                </select></Field>
                <Field label="Review reason"><textarea name="reason" rows={2} maxLength={500} className={field} required /></Field>
                <Button type="submit" disabled={busy}>Record review</Button>
              </form>}
          </td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

export function TariffRegister({ rates, admin, busy, url, submit }: {
  rates: Rate[]; admin: boolean; busy: boolean; url: string; submit: Submit;
}) {
  return <section className="space-y-3 rounded-lg border p-4" aria-label="Water tariffs">
    <h2 className="font-semibold">Water tariffs</h2>
    <p>Default {waterMoney(7000)} per m³. Scheduled rates apply from their effective date.</p>
    {rates.length > 0 && <div className="overflow-x-auto"><table className="w-full min-w-[35rem] text-left text-sm">
      <thead className="border-b bg-slate-100"><tr>
        <th scope="col" className="p-2">Effective from</th><th scope="col" className="p-2">Rate per m³</th>
        <th scope="col" className="p-2">Reason</th><th scope="col" className="p-2">Changed by</th>
      </tr></thead>
      <tbody className="divide-y">{rates.map(rate => <tr key={rate.id}>
        <th scope="row" className="p-2">{onDay(rate.effectiveFrom)}</th>
        <td className="p-2">{waterMoney(rate.minorPerM3)}</td><td className="p-2">{rate.reason}</td>
        <td className="p-2">{actor(rate.changedBy)} · {waterDateTime(rate.changedAt)}</td>
      </tr>)}</tbody>
    </table></div>}
    {admin && <form className="space-y-3" onSubmit={event => submit(event, url)}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Rate (KES per m³)"><input name="rate" inputMode="decimal" defaultValue="70.00" pattern="[0-9]{1,5}(\.[0-9]{1,2})?" required className={field} /></Field>
        <Field label="Effective from (Nairobi)"><input name="effectiveFrom" type="date" required className={field} /></Field>
        <Field label="Rate change reason"><input name="reason" maxLength={500} required className={field} /></Field>
      </div>
      <Button type="submit" disabled={busy}>Schedule rate</Button>
    </form>}
  </section>;
}
