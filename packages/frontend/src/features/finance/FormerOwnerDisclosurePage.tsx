import { EntitySelector } from '@/components/ui/EntitySelector';
import { listLandlords } from '@/features/landlords/api';
import { findFinanceProperties } from './selector-options';
import { useEffect, useState, type FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/features/auth/AuthContext';
import { apiClient } from '@/lib/api';

const root = '/admin/former-owner-disclosures';
const field = 'block w-full rounded border px-2 py-1';
const requestFields = [
  ['landlordId', 'Former landlord ID'],
  ['propertyId', 'Property ID'],
  ['requesterEvidence', 'Requester identity evidence reference'],
  ['ownershipEvidence', 'Historical ownership evidence reference'],
  ['purpose', 'Disclosure purpose'],
  ['recipientId', 'Verified recipient reference'],
  ['recipientEvidence', 'Recipient identity evidence reference'],
  [
    'corporateAuthority',
    'Corporate authority evidence reference (if applicable)',
  ],
  ['supersedesId', 'Prior rejected or cancelled case ID (optional)'],
] as const;
async function findLandlords(search: string) {
  const { landlords } = await listLandlords({ search, limit: 25 });
  return landlords.map(({ id, name }) => ({ id, label: name }));
}

const amounts = [
  ['RENT_BILLED', 'Rent billed'],
  ['RENT_ADJUSTMENTS', 'Signed rent adjustments'],
  ['RENT_ALLOCATED', 'Rent allocated'],
  ['RENT_OUTSTANDING', 'Outstanding rent principal'],
  ['RENT_OVERDUE', 'Valid overdue principal'],
] as const;
type Verification = {
  id: string;
  personReference: string;
  relationship: string;
  evidenceType: string;
  evidenceReference: string;
  authorityReference: string | null;
  verifierId: string;
  recordedAt: string;
  expiresAt: string;
  outcome: string;
};
type Detail = {
  recipientVerifications?: Verification[];
  id: string;
  state: string;
  legalHold: boolean;
  request: Record<string, unknown>;
  artifact: { sha256: string } | null;
  events: Array<{
    id: string;
    kind: string;
    actorId: string;
    recordedAt: string;
  }>;
};
type Item = {
  id: string;
  createdAt: string;
  state?: string;
  landlordId: string | null;
  propertyId: string | null;
};
function message(error: unknown) {
  return isAxiosError<{ error?: { message?: string } }>(error)
    ? (error.response?.data?.error?.message ?? 'Disclosure request failed.')
    : 'Disclosure request failed.';
}
export function FormerOwnerDisclosurePage() {
  const { hasPermission } = useAuth();
  const [rows, setRows] = useState<Item[]>();
  const [detail, setDetail] = useState<Detail>();
  const [preview, setPreview] = useState<string>();
  const [reviewedProof, setReviewedProof] = useState<Verification>();
  const [caseId, setCaseId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [creating, setCreating] = useState(false);
  const [landlordId, setLandlordId] = useState('');
  const [propertyId, setPropertyId] = useState('');
  const [action, setAction] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void apiClient
      .get<{ rows: Item[] }>(root, { signal: controller.signal })
      .then(({ data }) => setRows(data.rows))
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(message(reason));
      });
    return () => controller.abort();
  }, []);
  async function run(job: () => Promise<void>) {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await job();
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }
  async function inspect(id: string) {
    const { data } = await apiClient.get<Detail>(
      root + '/' + encodeURIComponent(id),
    );
    setDetail(data);
    setCaseId(data.id);
    setPreview(undefined);
    setReviewedProof(undefined);
    setAction('');
  }
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fields = form.getAll('fields');
    const request = Object.fromEntries(
      Array.from(form.entries()).filter(
        ([key, value]) => key !== 'fields' && value !== '',
      ),
    );
    void run(async () => {
      const { data } = await apiClient.post<{ id: string }>(root, {
        ...request,
        fields,
        recordedThrough: String(request['recordedThrough']) + ':00+03:00',
      });
      await inspect(data.id);
      const list = await apiClient.get<{ rows: Item[] }>(root);
      setRows(list.data.rows);
      setCreating(false);
      setLandlordId('');
      setPropertyId('');
      setSuccess('Request recorded.');
    });
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    const form = new FormData(event.currentTarget);
    const path = root + '/' + encodeURIComponent(detail.id);
    void run(async () => {
      if (action === 'APPROVED' || action === 'REJECTED') {
        await apiClient.post(path + '/decision', {
          decision: action,
          sha256: detail.artifact?.sha256,
          ...(action === 'APPROVED' && reviewedProof
            ? { verificationId: reviewedProof.id }
            : {}),
          reason: form.get('reason'),
        });
      } else if (action === 'revoke-recipient') {
        const proof = detail.recipientVerifications?.[0];
        if (!proof) return;
        await apiClient.post(
          path + '/recipient-verifications/' + proof.id + '/revoke',
          { reason: form.get('reason') },
        );
      } else if (action === 'cancel') {
        await apiClient.post(path + '/cancel', { reason: form.get('reason') });
      } else {
        await apiClient.post(path + '/retention', {
          kind: action,
          reason: form.get('reason'),
          ...(form.get('retainThrough')
            ? { retainThrough: form.get('retainThrough') }
            : {}),
        });
      }
      await inspect(detail.id);
      setSuccess('Case decision recorded.');
    });
  }
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">
        Former-owner historical disclosures
      </h1>
      <p>
        Administrator case preparation and review. Production release and
        deletion are disabled.
      </p>
      <Link className="underline" to="/finance/dashboard">
        Financial dashboard
      </Link>
      {error && <p role="alert">{error}</p>}
      {success && <p role="status">{success}</p>}
      {busy && <p role="status">Working…</p>}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run(() => inspect(caseId));
        }}
        className="flex items-end gap-2"
      >
        <label>
          Disclosure case ID
          <input
            value={caseId}
            onChange={(event) => setCaseId(event.target.value)}
            className={field}
            required
          />
        </label>
        <Button type="submit" disabled={busy}>
          Inspect case
        </Button>
      </form>
      {rows?.length === 0 && <p>No disclosure cases recorded.</p>}
      {rows?.length ? (
        <label>
          Recent cases
          <select
            className={field}
            value={rows.some((row) => row.id === caseId) ? caseId : ''}
            disabled={busy}
            onChange={(event) => {
              if (event.target.value)
                void run(() => inspect(event.target.value));
            }}
          >
            <option value="">Choose a case</option>
            {rows.map((row) => (
              <option key={row.id} value={row.id}>
                {row.createdAt} · {row.id}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {hasPermission('finance:former_owner_prepare') && (
        <Button type="button" onClick={() => setCreating(!creating)}>
          {creating ? 'Close request form' : 'New request'}
        </Button>
      )}
      {creating && (
        <form className="space-y-3 rounded border p-3" onSubmit={create}>
          <div className="grid gap-2 md:grid-cols-2">
            <EntitySelector label="Former landlord" name="landlordId" required
              controlClass={field} preload search={findLandlords} value={landlordId} onChange={setLandlordId} />
            <EntitySelector label="Property" name="propertyId" required
              controlClass={field} preload search={findFinanceProperties} value={propertyId} onChange={setPropertyId} />
            <EntitySelector key={landlordId + ':' + propertyId} label="Prior rejected or cancelled case (optional)"
              name="supersedesId" controlClass={field} disabled={!landlordId || !propertyId}
              options={rows?.filter((row) => row.landlordId === landlordId && row.propertyId === propertyId &&
                (row.state === 'REJECTED' || row.state === 'CANCELLED'))
                .map((row) => ({ id: row.id, label: row.createdAt.slice(0, 10) + ' · ' + row.state + ' · ' + row.id })) ?? []} />
            {requestFields.filter(([key]) => key !== 'landlordId' && key !== 'propertyId' && key !== 'supersedesId').map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  className={field}
                  name={key}
                  required={key !== 'corporateAuthority'}
                  maxLength={500}
                />
              </label>
            ))}
            <label>
              Statement start
              <input className={field} name="startDate" type="date" required />
            </label>
            <label>
              Statement end
              <input className={field} name="endDate" type="date" required />
            </label>
            <label>
              Recorded through (Nairobi time)
              <input
                className={field}
                name="recordedThrough"
                type="datetime-local"
                required
              />
            </label>
          </div>
          <fieldset>
            <legend>Aggregate fields</legend>
            {amounts.map(([key, label]) => (
              <label key={key} className="inline-block mr-3">
                <input type="checkbox" name="fields" value={key} /> {label}
              </label>
            ))}
          </fieldset>
          <Button type="submit" disabled={busy}>
            Record request
          </Button>
        </form>
      )}
      {detail && (
        <section className="space-y-3 rounded border p-3">
          <h2 className="font-semibold">Case {detail.id}</h2>
          <p>
            {detail.state.replace(/_/g, ' ')}
            {detail.legalHold ? ' · Legal hold' : ''}
          </p>
          <dl className="grid gap-2 sm:grid-cols-2">
            {Object.entries(detail.request).map(([key, value]) => (
              <div key={key}>
                <dt className="font-medium">
                  {requestFields.find(([name]) => name === key)?.[1] ?? key}
                </dt>
                <dd>
                  {Array.isArray(value) ? value.join(', ') : String(value)}
                </dd>
              </div>
            ))}
          </dl>
          {detail.artifact && (
            <p className="break-all">
              Artifact SHA-256 {detail.artifact.sha256}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {hasPermission('finance:former_owner_prepare') &&
              detail.state === 'REQUESTED' && (
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const { data } = await apiClient.post<{
                        report: unknown;
                      }>(root + '/' + detail.id + '/prepare', {});
                      await inspect(detail.id);
                      setPreview(JSON.stringify(data.report, null, 2));
                      setSuccess('Artifact prepared for independent review.');
                    })
                  }
                >
                  Prepare CSV
                </Button>
              )}
            {hasPermission('finance:former_owner_approve') &&
              detail.state === 'UNDER_REVIEW' && (
                <>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const { data } = await apiClient.get<{
                          preview: string;
                          recipientVerification: Verification;
                        }>(root + '/' + detail.id + '/review-artifact');
                        setPreview(data.preview);
                        setReviewedProof(data.recipientVerification);
                      })
                    }
                  >
                    Preview exact CSV
                  </Button>
                  <Button
                    disabled={!reviewedProof}
                    onClick={() => setAction('APPROVED')}
                  >
                    Approve
                  </Button>
                  <Button onClick={() => setAction('REJECTED')}>Reject</Button>
                </>
              )}
            {hasPermission('finance:former_owner_prepare') &&
              ['REQUESTED', 'UNDER_REVIEW', 'APPROVED'].includes(
                detail.state,
              ) && (
                <Button onClick={() => setAction('cancel')}>Cancel case</Button>
              )}
            <Button
              onClick={() =>
                setAction(
                  detail.legalHold ? 'LEGAL_HOLD_LIFTED' : 'LEGAL_HOLD_PLACED',
                )
              }
            >
              {detail.legalHold ? 'Lift legal hold' : 'Place legal hold'}
            </Button>
            <Button onClick={() => setAction('RETENTION_EXCEPTION_RECORDED')}>
              Record retention exception
            </Button>
          </div>
          <section className="space-y-2 rounded border p-3">
            <h3 className="font-semibold">Recipient verification</h3>
            {!detail.recipientVerifications?.length && (
              <p>No independent verification recorded.</p>
            )}
            <ul>
              {detail.recipientVerifications?.map((proof) => (
                <li key={proof.id}>
                  {proof.outcome} · {proof.personReference} ·{' '}
                  {proof.relationship} · Expires {proof.expiresAt}
                </li>
              ))}
            </ul>
            {hasPermission('finance:former_owner_verify_recipient') && (
              <details>
                <summary>Record independent verification</summary>
                <form
                  className="space-y-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const values = new FormData(event.currentTarget);
                    const authority = values.get('authorityReference');
                    const relationship = values.get('relationship');
                    void run(async () => {
                      await apiClient.post(
                        root + '/' + detail.id + '/recipient-verifications',
                        {
                          priorId:
                            detail.recipientVerifications?.[0]?.id ?? null,
                          personReference: values.get('personReference'),
                          relationship,
                          evidenceType:
                            relationship === 'FORMER_OWNER'
                              ? 'IDENTITY_DOCUMENT'
                              : 'CORPORATE_MANDATE',
                          evidenceReference: values.get('evidenceReference'),
                          ...(authority
                            ? { authorityReference: authority }
                            : {}),
                          outcome: values.get('outcome'),
                          expiresAt:
                            String(values.get('expiresAt')) + ':00+03:00',
                        },
                      );
                      await inspect(detail.id);
                      setSuccess('Recipient verification recorded.');
                    });
                  }}
                >
                  <label>
                    Verified person reference
                    <input
                      className={field}
                      name="personReference"
                      required
                      maxLength={100}
                    />
                  </label>
                  <label>
                    Relationship
                    <select className={field} name="relationship">
                      <option value="FORMER_OWNER">Former owner</option>
                      <option value="CORPORATE_REPRESENTATIVE">
                        Corporate representative
                      </option>
                    </select>
                  </label>
                  <label>
                    Secure identity evidence reference
                    <input
                      className={field}
                      name="evidenceReference"
                      required
                      minLength={10}
                      maxLength={500}
                    />
                  </label>
                  <label>
                    Corporate authority reference, when applicable
                    <input
                      className={field}
                      name="authorityReference"
                      maxLength={500}
                    />
                  </label>
                  <label>
                    Outcome
                    <select className={field} name="outcome">
                      <option value="VERIFIED">Verified</option>
                      <option value="REJECTED">Rejected</option>
                    </select>
                  </label>
                  <label>
                    Expires at (Nairobi time)
                    <input
                      className={field}
                      name="expiresAt"
                      type="datetime-local"
                      required
                    />
                  </label>
                  <Button type="submit" disabled={busy}>
                    Record verification
                  </Button>
                </form>
              </details>
            )}
            {hasPermission('finance:former_owner_verify_recipient') &&
              detail.recipientVerifications?.[0]?.outcome === 'VERIFIED' && (
                <Button
                  type="button"
                  onClick={() => setAction('revoke-recipient')}
                >
                  Revoke recipient verification
                </Button>
              )}
            {reviewedProof && (
              <dl className="grid gap-1 sm:grid-cols-2">
                <div>
                  <dt>Reviewed verification</dt>
                  <dd>{reviewedProof.id}</dd>
                </div>
                <div>
                  <dt>Verified person</dt>
                  <dd>{reviewedProof.personReference}</dd>
                </div>
                <div>
                  <dt>Evidence type</dt>
                  <dd>{reviewedProof.evidenceType}</dd>
                </div>
                <div>
                  <dt>Evidence reference</dt>
                  <dd>{reviewedProof.evidenceReference}</dd>
                </div>
                <div>
                  <dt>Authority reference</dt>
                  <dd>{reviewedProof.authorityReference ?? '—'}</dd>
                </div>
                <div>
                  <dt>Verifier</dt>
                  <dd>{reviewedProof.verifierId}</dd>
                </div>
                <div>
                  <dt>Verified at</dt>
                  <dd>{reviewedProof.recordedAt}</dd>
                </div>
                <div>
                  <dt>Expires at</dt>
                  <dd>{reviewedProof.expiresAt}</dd>
                </div>
              </dl>
            )}
          </section>
          {preview && (
            <pre className="overflow-x-auto rounded bg-gray-50 p-3 text-sm">
              {preview}
            </pre>
          )}
          {action && (
            <form className="space-y-2" onSubmit={submit}>
              <label>
                Decision reason
                <textarea
                  className={field}
                  name="reason"
                  minLength={10}
                  maxLength={500}
                  required
                />
              </label>
              {action === 'RETENTION_EXCEPTION_RECORDED' && (
                <label>
                  Preserve through
                  <input
                    type="date"
                    name="retainThrough"
                    className={field}
                    required
                  />
                </label>
              )}
              <Button type="submit" disabled={busy}>
                Record {action.replace(/_/g, ' ').toLowerCase()}
              </Button>
            </form>
          )}
          <h3 className="font-semibold">Case history</h3>
          <ul>
            {detail.events.map((event) => (
              <li key={event.id}>
                {event.kind.replace(/_/g, ' ')} · {event.recordedAt} ·{' '}
                {event.actorId}
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
