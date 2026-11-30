import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { isAxiosError } from 'axios';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/features/auth/AuthContext';

const endpoint = '/admin/landlord-financial-grants';
const fields = {
  RENT_BILLED: 'Rent billed',
  RENT_ADJUSTMENTS: 'Signed rent adjustments',
  RENT_ALLOCATED: 'Rent allocated',
  RENT_OUTSTANDING: 'Outstanding rent',
  RENT_OVERDUE: 'Overdue rent',
};
const control = 'block w-full rounded border px-2 py-1';
type Property = { id: string; name: string; reference: string };
type Review = {
  property: Property;
  episodeKey: string | null;
  episodeStart: string | null;
  ownershipEndsOn: string | null;
  businessDate: string;
  ambiguous: boolean;
  landlord: {
    name: string;
    identityRevision: number;
    user: { id: string; email: string; isActive: boolean } | null;
  };
};
type Event = {
  id: string;
  kind: string;
  recordedAt: string;
  actorId: string;
  reason: string;
};
type Grant = {
  id: string;
  fields: string[];
  expiresAt: string;
  reportStart: string;
  reportEnd: string;
  dashboard: boolean;
  statements: boolean;
  export: boolean;
  events: Array<{ kind: string; recordedAt: string }>;
};
const message = (error: unknown) =>
  isAxiosError<{ error?: { message?: string } }>(error)
    ? (error.response?.data?.error?.message ?? 'Grant request failed.')
    : 'Grant request failed.';

export function LandlordGrantsPage() {
  const { id = '' } = useParams();
  const { hasPermission } = useAuth();
  const [search, setSearch] = useState('');
  const [properties, setProperties] = useState<Property[]>([]);
  const [propertyId, setProperty] = useState('');
  const [review, setReview] = useState<Review>();
  const [grants, setGrants] = useState<Grant[]>([]);
  const [history, setHistory] = useState<{
    evidenceReference: string;
    events: Event[];
  }>();
  const [decision, setDecision] = useState<{
    id: string;
    kind: 'SUSPENDED' | 'REVOKED';
  }>();
  const [replacesId, setReplacement] = useState('');
  const [statement, setStatement] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function run(job: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await job();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  async function loadReview() {
    const params = { landlordId: id, propertyId };
    const [info, listing] = await Promise.all([
      apiClient.get<Review>(endpoint + '/review', { params }),
      apiClient.get<{ rows: Grant[] }>(endpoint, { params }),
    ]);
    setReview(info.data);
    setGrants(listing.data.rows);
    setHistory(undefined);
    setDecision(undefined);
  }
  function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !review?.episodeKey ||
      !review.landlord.user ||
      review.property.id !== propertyId
    )
      return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const expiresAt = String(data.get('expiresAt')) + ':00+03:00';
    void run(async () => {
      await apiClient.post(endpoint, {
        landlordId: id,
        propertyId,
        userId: review.landlord.user?.id,
        identityRevision: review.landlord.identityRevision,
        episodeKey: review.episodeKey,
        reportStart: data.get('reportStart'),
        reportEnd: data.get('reportEnd'),
        fields: data.getAll('fields'),
        dashboard: data.has('dashboard'),
        statements: data.has('statements'),
        export: data.has('export'),
        expiresAt,
        evidenceReference: data.get('evidenceReference'),
        reason: data.get('reason'),
        ...(replacesId ? { replacesId } : {}),
      });
      form.reset();
      setStatement(true);
      setReplacement('');
      await loadReview();
      setNotice('Grant recorded.');
    });
  }

  return (
    <section className="space-y-5">
      <h1 className="text-2xl font-semibold">Landlord financial grants</h1>
      <p>Administrator workflow. Landlord financial reporting is disabled.</p>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const { data } = await apiClient.get<{ properties: Property[] }>(
              '/finance/reporting/options',
              { params: { search } },
            );
            setProperties(data.properties);
            setNotice(
              data.properties.length
                ? 'Choose a property to review.'
                : 'No properties found.',
            );
          });
        }}
      >
        <label>
          Find property by name
          <input
            className={control}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <Button type="submit" disabled={busy}>
          Find properties
        </Button>
        <label>
          Property
          <select
            className={control}
            value={propertyId}
            disabled={busy}
            onChange={(event) => {
              setProperty(event.target.value);
              setReview(undefined);
              setGrants([]);
              setHistory(undefined);
              setDecision(undefined);
              setReplacement('');
            }}
          >
            <option value="">Select property</option>
            {properties.map((property) => (
              <option key={property.id} value={property.id}>
                {property.name} · {property.reference}
              </option>
            ))}
          </select>
        </label>
        <Button
          type="button"
          disabled={!propertyId || busy}
          onClick={() => void run(loadReview)}
        >
          Review ownership
        </Button>
      </form>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {busy && <p role="status">Working…</p>}
      {review && (
        <>
          <dl className="grid gap-2 rounded border p-4 sm:grid-cols-2">
            <div>
              <dt>Landlord</dt>
              <dd>{review.landlord.name}</dd>
            </div>
            <div>
              <dt>Linked account</dt>
              <dd>{review.landlord.user?.email ?? 'No linked account'}</dd>
            </div>
            <div>
              <dt>Current ownership</dt>
              <dd>
                {review.ambiguous
                  ? 'Ownership requires reconciliation'
                  : review.episodeStart
                    ? review.episodeStart +
                      ' to ' +
                      (review.ownershipEndsOn ?? 'ongoing')
                    : 'No eligible episode'}
              </dd>
            </div>
            <div>
              <dt>Ownership checked on</dt>
              <dd>{review.businessDate} (Nairobi)</dd>
            </div>
          </dl>
          {review.episodeKey &&
            hasPermission('finance:landlord_grant_create') && (
              <form onSubmit={issue} className="space-y-3 rounded border p-4">
                <h2 className="font-semibold">
                  {replacesId ? 'Issue replacement grant' : 'Issue grant'}
                </h2>
                <div className="grid gap-3 md:grid-cols-3">
                  <label>
                    Report start
                    <input
                      required
                      type="date"
                      name="reportStart"
                      className={control}
                      min={review.episodeStart ?? undefined}
                    />
                  </label>
                  <label>
                    Report end
                    <input
                      required
                      type="date"
                      name="reportEnd"
                      className={control}
                      max={review.ownershipEndsOn ?? undefined}
                    />
                  </label>
                  <label>
                    Expiry (Nairobi time)
                    <input
                      required
                      type="datetime-local"
                      name="expiresAt"
                      className={control}
                    />
                  </label>
                </div>
                <fieldset>
                  <legend>Permitted aggregate fields</legend>
                  {Object.entries(fields).map(([key, label]) => (
                    <label className="mr-4 inline-block" key={key}>
                      <input type="checkbox" name="fields" value={key} />{' '}
                      {label}
                    </label>
                  ))}
                </fieldset>
                <fieldset>
                  <legend>Permitted actions</legend>
                  <label className="mr-4">
                    <input type="checkbox" name="dashboard" /> Dashboard
                  </label>
                  <label className="mr-4">
                    <input
                      type="checkbox"
                      name="statements"
                      checked={statement}
                      onChange={(event) => setStatement(event.target.checked)}
                    />{' '}
                    Statements
                  </label>
                  {hasPermission('finance:landlord_grant_authorise_export') && (
                    <label>
                      <input
                        type="checkbox"
                        name="export"
                        disabled={!statement}
                      />{' '}
                      Authorise exports separately
                    </label>
                  )}
                </fieldset>
                <label>
                  Identity and authority evidence reference
                  <input
                    name="evidenceReference"
                    required
                    minLength={5}
                    maxLength={200}
                    className={control}
                  />
                </label>
                <label>
                  Approval reason
                  <textarea
                    name="reason"
                    required
                    minLength={5}
                    maxLength={500}
                    className={control}
                  />
                </label>
                <Button type="submit" disabled={busy}>
                  {replacesId ? 'Supersede grant' : 'Issue grant'}
                </Button>
                {replacesId && (
                  <Button type="button" onClick={() => setReplacement('')}>
                    Cancel replacement
                  </Button>
                )}
              </form>
            )}
          <h2 className="font-semibold">Grant history</h2>
          {grants.length === 0 ? (
            <p>No grants recorded for this property and landlord.</p>
          ) : (
            grants.map((grant) => {
              const stopped = grant.events.some(
                (event) =>
                  event.kind === 'REVOKED' || event.kind === 'SUPERSEDED',
              );
              const suspended = grant.events.some(
                (event) => event.kind === 'SUSPENDED',
              );
              return (
                <article
                  className="space-y-2 rounded border p-3"
                  key={grant.id}
                >
                  <p>
                    {grant.reportStart.slice(0, 10)} to{' '}
                    {grant.reportEnd.slice(0, 10)} · Expires {grant.expiresAt}
                  </p>
                  <p>
                    {grant.fields
                      .map(
                        (field) =>
                          fields[field as keyof typeof fields] ?? field,
                      )
                      .join(', ')}
                  </p>
                  <p>
                    {[
                      grant.dashboard && 'Dashboard',
                      grant.statements && 'Statements',
                      grant.export && 'Export authorised',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p>{grant.events.map((event) => event.kind).join(' · ')}</p>
                  <div className="flex flex-wrap gap-2">
                    {hasPermission('finance:landlord_grant_audit') && (
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const { data } = await apiClient.get<{
                              evidenceReference: string;
                              events: Event[];
                            }>(endpoint + '/' + grant.id + '/events');
                            setHistory(data);
                          })
                        }
                      >
                        View audit history
                      </Button>
                    )}
                    {!stopped &&
                      hasPermission('finance:landlord_grant_revoke') && (
                        <>
                          {!suspended && (
                            <Button
                              disabled={busy}
                              onClick={() =>
                                setDecision({ id: grant.id, kind: 'SUSPENDED' })
                              }
                            >
                              Suspend
                            </Button>
                          )}
                          <Button
                            disabled={busy}
                            onClick={() =>
                              setDecision({ id: grant.id, kind: 'REVOKED' })
                            }
                          >
                            Revoke
                          </Button>
                          {review.episodeKey &&
                            hasPermission('finance:landlord_grant_create') && (
                              <Button
                                type="button"
                                disabled={busy}
                                onClick={() => setReplacement(grant.id)}
                              >
                                Prepare replacement
                              </Button>
                            )}
                        </>
                      )}
                  </div>
                </article>
              );
            })
          )}
          {decision && (
            <form
              className="space-y-2 rounded border p-3"
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                void run(async () => {
                  await apiClient.post(
                    endpoint + '/' + decision.id + '/decisions',
                    { kind: decision.kind, reason: data.get('reason') },
                  );
                  await loadReview();
                  setNotice('Grant decision recorded.');
                });
              }}
            >
              <label>
                {decision.kind === 'REVOKED'
                  ? 'Revocation reason'
                  : 'Suspension reason'}
                <input
                  className={control}
                  name="reason"
                  required
                  minLength={5}
                  maxLength={500}
                />
              </label>
              <Button type="submit" disabled={busy}>
                Record decision
              </Button>
              <Button type="button" onClick={() => setDecision(undefined)}>
                Cancel
              </Button>
            </form>
          )}
          {history && (
            <section className="rounded border p-3">
              <h2 className="font-semibold">Audit history</h2>
              <p>Evidence reference {history.evidenceReference}</p>
              <ul>
                {history.events.map((entry) => (
                  <li key={entry.id}>
                    {entry.kind} · {entry.recordedAt} · {entry.actorId} ·{' '}
                    {entry.reason}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </section>
  );
}
