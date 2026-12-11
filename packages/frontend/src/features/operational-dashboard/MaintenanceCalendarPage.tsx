import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';

const dayMs = 86400000;
const field = 'block w-full rounded border border-gray-400 bg-transparent p-2';
const nairobiTime = new Intl.DateTimeFormat('en-KE', {
  timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'short',
});
const monthLabel = new Intl.DateTimeFormat('en-KE', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dateKey = (date: Date) => date.toISOString().slice(0, 10);
const nairobiDay = (date: Date) => dateKey(new Date(date.getTime() + 3 * 60 * 60 * 1000));
const dayStart = (day: string) => Date.parse(day + 'T00:00:00+03:00');

type Entry = {
  id: string;
  kind: 'work_order' | 'inspection';
  property: string;
  building: string | null;
  unit: string | null;
  startsAt: string;
  endsAt: string;
  status: string;
};
type View = 'month' | 'agenda';
type Page = { items: Entry[]; nextCursor: string | null };
type Filters = { from: string; until: string; propertyId?: string; kind?: string; status: string };

function overlaps(entry: Entry, day: string) {
  const start = dayStart(day);
  return Date.parse(entry.startsAt) < start + dayMs && Date.parse(entry.endsAt) > start;
}

function CalendarResults({ filters, days, month, view, onViewChange }: {
  filters: Filters; days: Date[]; month: number; view: View; onViewChange: (view: View) => void;
}) {
  const [selected, setSelected] = useState('');
  const [cursor, setCursor] = useState<string>();
  const [page, setPage] = useState<Page>({ items: [], nextCursor: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    void apiClient.get<Page>('/operations/calendar', {
      params: { ...filters, cursor },
      signal: controller.signal,
    }).then(({ data }) => {
      if (!controller.signal.aborted) setPage((previous) => ({
        items: cursor ? [...previous.items, ...data.items] : data.items,
        nextCursor: data.nextCursor,
      }));
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [cursor, filters, retry]);

  const entries = view === 'month' && selected
    ? page.items.filter((entry) => overlaps(entry, selected))
    : page.items;
  return (
    <section className="space-y-4" aria-label="Scheduled maintenance">
      <div className="flex gap-2" role="group" aria-label="Calendar view">
        <Button aria-pressed={view === 'month'} onClick={() => onViewChange('month')}>Month</Button>
        <Button aria-pressed={view === 'agenda'} onClick={() => onViewChange('agenda')}>Agenda</Button>
      </div>
      {loading && <p role="status">Loading schedule…</p>}
      {error && <div role="alert">The schedule could not be loaded. <Button onClick={() => setRetry((value) => value + 1)}>Retry</Button></div>}
      {view === 'month' && (
        <div className="grid grid-cols-7 gap-1 text-center" aria-label="Month calendar">
          {weekdays.map((day) => <span key={day} className="py-1 text-xs font-medium">{day}</span>)}
          {days.map((date) => {
            const day = dateKey(date);
            const count = page.items.filter((entry) => overlaps(entry, day)).length;
            return (
              <button key={day} type="button" aria-label={day + ', ' + count + ' loaded scheduled items'}
                aria-pressed={selected === day}
                className={'min-h-11 rounded border border-gray-400 p-1 aria-pressed:ring-2 aria-pressed:ring-blue-600 ' +
                  (date.getUTCMonth() === month ? '' : 'opacity-60')}
                onClick={() => setSelected(selected === day ? '' : day)}>
                <span>{date.getUTCDate()}</span>
                {count > 0 && <span className="block text-xs font-semibold">{count}</span>}
              </button>
            );
          })}
        </div>
      )}
      <h2 className="text-lg font-semibold">{view === 'month' && selected ? 'Schedule for ' + selected : 'Schedule agenda'}</h2>
      {!loading && !error && !entries.length && <p>No scheduled items in this view.</p>}
      {entries.length > 0 && (
        <div className="overflow-x-auto rounded-lg border" tabIndex={0} role="region" aria-label="Schedule table">
          <table className="w-full min-w-[42rem] text-left text-sm">
            <thead className="border-b bg-gray-50 text-gray-800"><tr>
              <th scope="col" className="p-3">Location</th>
              <th scope="col" className="p-3">Start (EAT)</th>
              <th scope="col" className="p-3">End (EAT)</th>
              <th scope="col" className="p-3">Status</th>
              <th scope="col" className="p-3">Record</th>
            </tr></thead>
            <tbody className="divide-y">
              {entries.map(entry => <tr key={entry.kind + ':' + entry.id} className="align-top">
                <th scope="row" className="p-3 font-medium">
                  {[entry.property, entry.building, entry.unit].filter(Boolean).join(' · ')}
                </th>
                <td className="whitespace-nowrap p-3">
                  <time dateTime={entry.startsAt}>{nairobiTime.format(new Date(entry.startsAt))}</time>
                </td>
                <td className="whitespace-nowrap p-3">
                  <time dateTime={entry.endsAt}>{nairobiTime.format(new Date(entry.endsAt))}</time>
                </td>
                <td className="p-3 capitalize">{entry.status.toLowerCase().replace(/_/g, ' ')}</td>
                <td className="p-3">
                  <Link className="underline" to={(entry.kind === 'inspection' ? '/inspections' : '/work-orders') + '?open=' + entry.id}>
                    {entry.kind === 'inspection' ? 'Open inspection' : 'Open work order'}
                  </Link>
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>
      )}
      {page.nextCursor && (
        <div>
          <p className="text-sm">More scheduled items are available. Calendar counts reflect loaded items.</p>
          <Button disabled={loading || error} onClick={() => setCursor(page.nextCursor ?? undefined)}>Load more</Button>
        </div>
      )}
    </section>
  );
}

export function MaintenanceCalendarPage() {
  const [view, setView] = useState<View>('month');
  const [month, setMonth] = useState(() => nairobiDay(new Date()).slice(0, 7));
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('active');
  const [propertyInput, setPropertyInput] = useState('');
  const [propertyId, setPropertyId] = useState('');
  const first = new Date(month + '-01T00:00:00Z');
  const offset = (first.getUTCDay() + 6) % 7;
  const gridStart = first.getTime() - offset * dayMs;
  const days = Array.from({ length: 42 }, (_, index) => new Date(gridStart + index * dayMs));
  const filters = useMemo(() => ({
    from: dateKey(new Date(gridStart)),
    until: dateKey(new Date(gridStart + 42 * dayMs)),
    ...(kind ? { kind } : {}),
    status,
    ...(propertyId ? { propertyId } : {}),
  }), [gridStart, kind, status, propertyId]);

  function moveMonth(direction: number) {
    const next = new Date(first);
    next.setUTCMonth(next.getUTCMonth() + direction);
    setMonth(dateKey(next).slice(0, 7));
  }

  return (
    <main className="mx-auto max-w-6xl space-y-4">
      <Link className="underline" to="/operational-dashboard">Back to operational dashboard</Link>
      <h1 className="text-2xl font-semibold">Maintenance calendar</h1>
      <p>Schedule times are shown in Nairobi time.</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => moveMonth(-1)}>Previous month</Button>
        <h2 className="font-semibold" aria-live="polite">{monthLabel.format(first)}</h2>
        <Button onClick={() => moveMonth(1)}>Next month</Button>
      </div>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); setPropertyId(propertyInput.trim()); }}>
        <label>Property ID<input className={field} maxLength={100} value={propertyInput} onChange={(event) => setPropertyInput(event.target.value)} /></label>
        <Button type="submit">Filter property</Button>
        <label>Event type<select className={field} value={kind} onChange={(event) => setKind(event.target.value)}>
          <option value="">All event types</option><option value="work_order">Work orders</option><option value="inspection">Inspections</option>
        </select></label>
        <label>Status<select className={field} value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="active">Active</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option><option value="all">All statuses</option>
        </select></label>
      </form>
      <CalendarResults key={JSON.stringify(filters)} filters={filters} days={days} month={first.getUTCMonth()} view={view} onViewChange={setView} />
    </main>
  );
}
