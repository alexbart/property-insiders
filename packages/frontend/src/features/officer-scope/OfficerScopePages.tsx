import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiClient } from '@/lib/api';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { showWaterMeterLinks } from '@/features/water-meters/WaterMetersPage';

type Location = { id: string; name: string };
type Property = {
  id: string; reference: string; name: string; status: string;
  classification: string; type: string; officerLocation: Location | null;
};
type Officer = { id: string; email: string; fullName: string | null };
type Targets = { properties: Property[]; officers: Officer[] };
type Grant = {
  id: string; expiresAt: string | null; revokedAt: string | null; reason: string;
  location: { name: string } | null; property: { name: string; reference: string } | null;
};
type Page<T> = { items: T[]; next: string | null };

const officerApi = '/officer/properties';
const adminApi = '/admin/officer-scope';
const field = 'w-full rounded border border-slate-300 bg-white px-3 py-2 text-slate-900';
const panel = 'space-y-3 rounded-lg border border-slate-200 bg-white p-4 text-slate-900';
const message = (cause: unknown) => cause instanceof Error ? cause.message : 'The request could not be completed.';
const dateLabel = (value: string) => new Date(value).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'short' });

export function AssignedPropertiesPage(): JSX.Element {
  const [rows, setRows] = useState<Property[]>([]);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    setRows([]);
    setNext(null);
    void apiClient.get<Page<Property>>(officerApi, { params: { search: query } })
      .then(({ data }) => { if (active) { setRows(data.items); setNext(data.next); } })
      .catch((cause: unknown) => { if (active) setError(message(cause)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [query]);

  async function more(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      const { data } = await apiClient.get<Page<Property>>(officerApi, { params: { search: query, after: next } });
      setRows((current) => [...current, ...data.items]);
      setNext(data.next);
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Assigned properties</h1>
      <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(search.trim()); }}>
        <label className="max-w-sm flex-1">Search by name or reference
          <input className={field} value={search} maxLength={100} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <Button type="submit" disabled={busy}>Search</Button>
      </form>
      {error && <Alert variant="danger">{error}</Alert>}
      {busy && <p role="status">Loading properties...</p>}
      {!busy && !error && rows.length === 0 && <p>No assigned properties match your search.</p>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {rows.map((property) => <li key={property.id} className={panel}>
          <Link className="font-semibold text-teal-800 underline" to={'/assigned-properties/' + property.id}>{property.name}</Link>
          <p>{property.reference} · {property.officerLocation?.name ?? 'No location'}</p>
        </li>)}
      </ul>
      {next && <Button type="button" disabled={busy} onClick={() => void more()}>Load more</Button>}
    </section>
  );
}

export function AssignedPropertyPage(): JSX.Element {
  const { id } = useParams();
  const [property, setProperty] = useState<Property | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setProperty(null);
    setError('');
    void apiClient.get<Property>(officerApi + '/' + id)
      .then(({ data }) => { if (active) setProperty(data); })
      .catch((cause: unknown) => { if (active) setError(message(cause)); });
    return () => { active = false; };
  }, [id]);

  return <section className="space-y-4">
    <Link className="underline" to="/assigned-properties">Back to assigned properties</Link>
    {error ? <Alert variant="danger">{error}</Alert> : property ? <div className={panel}>
      <h1 className="text-2xl font-semibold">{property.name}</h1>
      <p>{property.reference} · {property.officerLocation?.name ?? 'No location'}</p>
      <p>{property.classification} · {property.type} · {property.status}</p>
      {showWaterMeterLinks && <Link className="underline" to={'/water-meters/' + property.id}>Water meters</Link>}
    </div> : <p role="status">Loading property...</p>}
  </section>;
}

export function OfficerScopeAdminPage(): JSX.Element {
  const [locations, setLocations] = useState<Location[]>([]);
  const [name, setName] = useState('');
  const [properties, setProperties] = useState<Property[]>([]);
  const [officers, setOfficers] = useState<Officer[]>([]);
  const [propertySearch, setPropertySearch] = useState('');
  const [officerSearch, setOfficerSearch] = useState('');
  const [tagProperty, setTagProperty] = useState('');
  const [tagLocation, setTagLocation] = useState('');
  const [userId, setUserId] = useState('');
  const [kind, setKind] = useState<'LOCATION' | 'PROPERTY_EXCEPTION'>('LOCATION');
  const [target, setTarget] = useState('');
  const [expiry, setExpiry] = useState('');
  const [reason, setReason] = useState('');
  const [revokeId, setRevokeId] = useState('');
  const [revokeReason, setRevokeReason] = useState('');
  const [grants, setGrants] = useState<Page<Grant>>({ items: [], next: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    let active = true;
    void Promise.all([apiClient.get<Location[]>(adminApi + '/locations'), apiClient.get<Targets>(adminApi + '/targets')])
      .then(([where, options]) => {
        if (!active) return;
        setLocations(where.data);
        setProperties(options.data.properties);
        setOfficers(options.data.officers);
      })
      .catch((cause: unknown) => { if (active) setError(message(cause)); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setGrants({ items: [], next: null });
    setRevokeId('');
    setRevokeReason('');
    if (userId) void apiClient.get<Page<Grant>>(adminApi + '/grants/' + userId)
      .then(({ data }) => { if (active) setGrants(data); })
      .catch((cause: unknown) => { if (active) setError(message(cause)); });
    return () => { active = false; };
  }, [userId]);

  function submit(event: FormEvent, operation: () => Promise<void>): void {
    event.preventDefault();
    setBusy(true);
    setError('');
    setSuccess('');
    void operation().catch((cause: unknown) => setError(message(cause))).finally(() => setBusy(false));
  }

  const locationOptions = locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>);
  const propertyOptions = properties.map((property) => <option key={property.id} value={property.id}>{property.reference} - {property.name}</option>);

  return <section className="space-y-4">
    <h1 className="text-2xl font-semibold">Officer property access</h1>
    {error && <Alert variant="danger">{error}</Alert>}
    {success && <Alert variant="success">{success}</Alert>}
    <div className="grid gap-4 md:grid-cols-2">
      <form className={panel} onSubmit={(event) => submit(event, async () => {
        const { data } = await apiClient.post<Location>(adminApi + '/locations', { name });
        setLocations((current) => [...current, data].sort((a, b) => a.name.localeCompare(b.name)));
        setName('');
        setSuccess('Location created.');
      })}>
        <h2 className="font-semibold">Create a location</h2>
        <label className="block">Location name<input required className={field} value={name} maxLength={100} onChange={(event) => setName(event.target.value)} /></label>
        <Button type="submit" disabled={busy}>Create location</Button>
      </form>
      <form className={panel} onSubmit={(event) => submit(event, async () => {
        const { data } = await apiClient.get<Targets>(adminApi + '/targets', { params: { search: propertySearch.trim() } });
        setProperties(data.properties);
        setTagProperty('');
        if (kind === 'PROPERTY_EXCEPTION') setTarget('');
      })}>
        <h2 className="font-semibold">Find properties</h2>
        <label className="block">Property name or reference<input className={field} value={propertySearch} maxLength={100} onChange={(event) => setPropertySearch(event.target.value)} /></label>
        <Button type="submit" disabled={busy}>Find properties</Button>
      </form>
      <form className={panel} onSubmit={(event) => submit(event, async () => {
        const { data } = await apiClient.patch<Property>(adminApi + '/properties/' + tagProperty + '/location', { locationId: tagLocation || null });
        setProperties((current) => current.map((property) => property.id === data.id ? data : property));
        setSuccess('Property location saved.');
      })}>
        <h2 className="font-semibold">Set a property location</h2>
        <label className="block">Property<select required className={field} value={tagProperty} onChange={(event) => {
          const value = event.target.value;
          setTagProperty(value);
          setTagLocation(properties.find((property) => property.id === value)?.officerLocation?.id ?? '');
        }}><option value="">Select a property</option>{propertyOptions}</select></label>
        <label className="block">Location<select className={field} value={tagLocation} onChange={(event) => setTagLocation(event.target.value)}>
          <option value="">No location</option>{locationOptions}</select></label>
        <Button type="submit" disabled={busy || !tagProperty}>Save location</Button>
      </form>
      <form className={panel} onSubmit={(event) => submit(event, async () => {
        const { data } = await apiClient.get<Targets>(adminApi + '/targets', { params: { search: officerSearch.trim() } });
        setOfficers(data.officers);
        setUserId('');
      })}>
        <h2 className="font-semibold">Find officers</h2>
        <label className="block">Officer name or email<input className={field} value={officerSearch} maxLength={100} onChange={(event) => setOfficerSearch(event.target.value)} /></label>
        <Button type="submit" disabled={busy}>Find officers</Button>
      </form>
    </div>

    <form className={panel} onSubmit={(event) => submit(event, async () => {
      const expiresAt = expiry ? new Date(expiry + '+03:00').toISOString() : undefined;
      await apiClient.post(adminApi + '/grants', {
        userId, kind, reason, expiresAt, ...(kind === 'LOCATION' ? { locationId: target } : { propertyId: target }),
      });
      const { data } = await apiClient.get<Page<Grant>>(adminApi + '/grants/' + userId);
      setGrants(data);
      setReason('');
      setExpiry('');
      setSuccess('Access granted.');
    })}>
      <h2 className="font-semibold">Grant access</h2>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block">Operations Officer<select required className={field} disabled={busy} value={userId} onChange={(event) => setUserId(event.target.value)}>
          <option value="">Select an officer</option>
          {officers.map((officer) => <option key={officer.id} value={officer.id}>{officer.fullName || officer.email}</option>)}
        </select></label>
        <label className="block">Access type<select className={field} value={kind} onChange={(event) => {
          setKind(event.target.value === 'PROPERTY_EXCEPTION' ? 'PROPERTY_EXCEPTION' : 'LOCATION');
          setTarget('');
        }}><option value="LOCATION">Location</option><option value="PROPERTY_EXCEPTION">Temporary property exception</option></select></label>
        <label className="block">{kind === 'LOCATION' ? 'Grant location' : 'Exception property'}
          <select required className={field} value={target} onChange={(event) => setTarget(event.target.value)}>
            <option value="">Select a target</option>{kind === 'LOCATION' ? locationOptions : propertyOptions}
          </select></label>
        <label className="block">Expiry (Nairobi time)<input type="datetime-local" className={field} required={kind === 'PROPERTY_EXCEPTION'} value={expiry} onChange={(event) => setExpiry(event.target.value)} /></label>
      </div>
      <label className="block">Reason<textarea required className={field} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} /></label>
      <Button type="submit" disabled={busy || !userId || !target}>Grant access</Button>
    </form>

    {userId && <div className={panel}>
      <h2 className="font-semibold">Grant history</h2>
      {grants.items.length === 0 && <p>No grants recorded for this officer.</p>}
      <ul className="divide-y divide-slate-200">
        {grants.items.map((grant) => {
          const expired = grant.expiresAt && new Date(grant.expiresAt) <= new Date();
          return <li key={grant.id} className="space-y-1 py-3">
            <p className="font-medium">{grant.location?.name ?? grant.property?.name} · {grant.revokedAt ? 'Revoked' : expired ? 'Expired' : 'Active'}</p>
            <p>{grant.reason}</p>
            {grant.expiresAt && <p>Expiry {dateLabel(grant.expiresAt)}</p>}
            {!grant.revokedAt && !expired && revokeId !== grant.id && <Button type="button" variant="outline" disabled={busy} onClick={() => {
              setRevokeId(grant.id);
              setRevokeReason('');
            }}>Revoke access</Button>}
            {revokeId === grant.id && <form className="space-y-2" onSubmit={(event) => submit(event, async () => {
              await apiClient.post(adminApi + '/grants/' + grant.id + '/revoke', { reason: revokeReason });
              const { data } = await apiClient.get<Page<Grant>>(adminApi + '/grants/' + userId);
              setGrants(data);
              setRevokeId('');
              setSuccess('Access revoked.');
            })}>
              <label className="block">Reason for revocation<input required maxLength={500} value={revokeReason} className={field} onChange={(event) => setRevokeReason(event.target.value)} /></label>
              <Button type="submit" variant="danger" disabled={busy}>Confirm revocation</Button>
            </form>}
          </li>;
        })}
      </ul>
      {grants.next && <form onSubmit={(event) => submit(event, async () => {
        const { data } = await apiClient.get<Page<Grant>>(adminApi + '/grants/' + userId, { params: { after: grants.next } });
        setGrants((current) => ({ items: [...current.items, ...data.items], next: data.next }));
      })}><Button type="submit" disabled={busy}>Load older grants</Button></form>}
    </div>}
  </section>;
}
