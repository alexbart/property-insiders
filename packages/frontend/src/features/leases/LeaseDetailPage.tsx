import { formatEat } from '@/lib/format-eat';
import { LeaseDamageReports } from './LeaseDamageReports';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { confirmDialog } from '@/lib/dialog';
import { FinancialSummary } from '@/features/finance/FinancialLedgerPage';
import { ScopedArrearsSummary } from '@/features/finance/ArrearsPage';
import { LeaseRentCharges, RentBillingPage } from '@/features/finance/RentBillingPage';
import {
  leaseApi,
  message,
  money,
  type Lease,
  type LeaseDocument,
  type LeaseAuditEvent,
} from './api';

const tabs = [
  'Overview',
  'Tenant',
  'Unit',
  'Financial Terms',
  'Financial Summary',
  'Documents',
  'Lease History',
  'Damage reports',
  'Audit',
] as const;
const documentTypes = [
  'SIGNED_AGREEMENT',
  'RENEWAL_AGREEMENT',
  'AMENDMENT',
  'HANDOVER',
  'TERMINATION_AGREEMENT',
  'OTHER',
];

export function LeaseDetailPage() {
  const { id = '' } = useParams();
  const { hasRole, hasPermission } = useAuth();
  const staff = hasRole('ADMIN');
  const canDocuments = staff && hasPermission('lease_document:read');
  const canAudit = staff && hasPermission('audit:read');
  const [lease, setLease] = useState<Lease>();
  const [tab, setTab] = useState<(typeof tabs)[number]>('Overview');
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<'terminate' | 'cancel'>();
  const [docs, setDocs] = useState<LeaseDocument[]>();
  const [audit, setAudit] = useState<LeaseAuditEvent[]>();
  const [history, setHistory] = useState<Lease[]>();

  useEffect(() => {
    let current = true;
    void leaseApi
      .get(id)
      .then((value) => {
        if (current) setLease(value);
      })
      .catch((cause: unknown) => {
        if (current) setError(message(cause));
      });
    return () => {
      current = false;
    };
  }, [id, revision]);

  useEffect(() => {
    let current = true;
    const fail = (cause: unknown) => {
      if (current) setError(message(cause));
    };
    if (tab === 'Documents' && canDocuments) {
      void leaseApi
        .documents(id)
        .then((value) => {
          if (current) setDocs(value);
        })
        .catch(fail);
    }
    if (tab === 'Audit' && canAudit) {
      void leaseApi
        .audit(id)
        .then((value) => {
          if (current) setAudit(value);
        })
        .catch(fail);
    }
    if (tab === 'Lease History' && lease?.unitId) {
      void leaseApi
        .list({ unitId: lease.unitId, limit: 100 })
        .then((value) => {
          if (current)
            setHistory(
              value.leases.filter(
                (row) =>
                  row.id === id ||
                  row.previousLeaseId === id ||
                  row.id === lease.previousLeaseId
              )
            );
        })
        .catch(fail);
    }
    return () => {
      current = false;
    };
  }, [
    tab,
    id,
    lease?.unitId,
    lease?.previousLeaseId,
    canDocuments,
    canAudit,
    revision,
  ]);

  async function change(
    action: 'activate' | 'terminate' | 'cancel',
    reason?: string
  ) {
    if (
      !(await confirmDialog({
        title:
          action === 'activate'
            ? 'Commit lease'
            : `${action === 'terminate' ? 'Terminate' : 'Cancel'} lease`,
        message:
          action === 'terminate'
            ? 'End this lease and move the unit to pending vacation?'
            : action === 'cancel'
              ? 'Cancel this unactivated lease?'
              : 'Schedule or activate this lease according to its start date?',
        confirmText: 'Confirm',
      }))
    )
      return;
    setBusy(true);
    setError('');
    try {
      setLease(await leaseApi.action(id, action, reason));
      setPending(undefined);
      refresh((value) => value + 1);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function addDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setError('');
    try {
      await leaseApi.addDocument(id, {
        documentType: String(fields.get('documentType')),
        fileName: String(fields.get('fileName')),
        storageKey: String(fields.get('storageKey')),
        contentType: String(fields.get('contentType')),
        sizeBytes: Number(fields.get('sizeBytes')),
      });
      form.reset();
      refresh((value) => value + 1);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  if (!lease)
    return error ? (
      <p role="alert">{error}</p>
    ) : (
      <p role="status">Loading lease…</p>
    );
  const allowedTabs = tabs.filter(
    (name) =>
      (name !== 'Audit' || canAudit) &&
      (name !== 'Documents' || canDocuments) &&
      (name !== 'Financial Summary' || hasPermission('finance:summary_read')) &&
      (name !== 'Tenant' || staff) &&
      (name !== 'Damage reports' ||
        ((staff || hasRole('TENANT')) && ['ACTIVE', 'EXPIRED', 'TERMINATED'].includes(lease.status)))
  );
  const unactivated = lease.status === 'DRAFT' || lease.status === 'SCHEDULED';
  return (
    <section className="space-y-4">
      <Link to="/leases" className="text-primary-700">
        Back to leases
      </Link>
      <h1 className="text-2xl font-bold">{lease.reference}</h1>
      <p>
        {lease.status} · {lease.unit.property.name} · {lease.unit.reference}
      </p>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {staff && (
        <div className="flex flex-wrap gap-2">
          {lease.status === 'DRAFT' && hasPermission('lease:update') && (
            <Link
              to={`/leases/${id}/edit`}
              className="rounded border px-4 py-2"
            >
              Edit draft
            </Link>
          )}
          {unactivated && hasPermission('lease:activate') && (
            <Button
              disabled={busy}
              onClick={() => {
                void change('activate');
              }}
            >
              Activate or schedule
            </Button>
          )}
          {unactivated && hasPermission('lease:cancel') && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setPending('cancel')}
            >
              Cancel lease
            </Button>
          )}
          {lease.status === 'ACTIVE' && hasPermission('lease:terminate') && (
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => setPending('terminate')}
            >
              Terminate
            </Button>
          )}
          {['ACTIVE', 'EXPIRED', 'TERMINATED'].includes(lease.status) &&
            hasPermission('lease:renew') && (
              <Link
                to={`/leases/${id}/renew`}
                className="rounded border px-4 py-2"
              >
                Renew lease
              </Link>
            )}
        </div>
      )}
      {pending && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void change(
              pending,
              String(new FormData(event.currentTarget).get('reason'))
            );
          }}
        >
          <Input
            name="reason"
            label={
              pending === 'cancel'
                ? 'Cancellation reason'
                : 'Termination reason'
            }
            required
            maxLength={1000}
          />
          <Button type="submit" variant="danger" disabled={busy}>
            {pending === 'cancel' ? 'Cancel lease' : 'End lease'}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setPending(undefined)}
          >
            Back
          </Button>
        </form>
      )}
      <nav aria-label="Lease sections" className="flex flex-wrap gap-2">
        {allowedTabs.map((name) => (
          <Button
            key={name}
            variant={tab === name ? 'primary' : 'outline'}
            onClick={() => setTab(name)}
          >
            {name}
          </Button>
        ))}
      </nav>
      <div className="space-y-3 rounded border bg-white p-4">
        {tab === 'Damage reports' && allowedTabs.includes('Damage reports') && (
          <LeaseDamageReports key={id} leaseId={id} canRecord={staff && hasPermission('lease:update')} />
        )}
        {tab === 'Overview' && (
          <>
            <p>
              {lease.leaseType} · {lease.startDate} to{' '}
              {lease.endDate ?? 'Open ended'}
            </p>
            {lease.actualEndDate && <p>Actual end: {lease.actualEndDate}</p>}
            {lease.moveInDate && <p>Move-in date: {lease.moveInDate}</p>}
            {lease.signedDate && <p>Signed: {lease.signedDate}</p>}
            {lease.terms && (
              <p className="whitespace-pre-wrap">{lease.terms}</p>
            )}
            {lease.notes && (
              <p className="whitespace-pre-wrap">{lease.notes}</p>
            )}
          </>
        )}
        {tab === 'Tenant' && lease.tenant && (
          <>
            <Link to={`/tenants/${lease.tenant.id}`}>
              {lease.tenant.firstName} {lease.tenant.lastName}
            </Link>
            <p>
              {lease.tenant.email ?? 'Email not provided'} ·{' '}
              {lease.tenant.phoneNumber}
            </p>
          </>
        )}
        {tab === 'Unit' && (
          <p>
            {lease.unit.property.name} ·{' '}
            {lease.unit.building?.name ?? 'Standalone unit'} ·{' '}
            {lease.unit.reference} · {lease.unit.status}
          </p>
        )}
        {tab === 'Financial Terms' && (
          <dl className="grid gap-3 sm:grid-cols-3">
            <div>
              <dt>Monthly rent</dt>
              <dd>{money(lease.monthlyRent)}</dd>
            </div>
            <div>
              <dt>Agreed deposit</dt>
              <dd>{money(lease.depositAmount)}</dd>
            </div>
            <div>
              <dt>Rent due day</dt>
              <dd>{lease.rentDueDay}</dd>
            </div>
          </dl>
        )}
        {tab === 'Financial Summary' && hasPermission('finance:summary_read') && (
          <div className="space-y-5">
            <FinancialSummary path={`/leases/${lease.id}/financial-summary`} />
            <ScopedArrearsSummary path={`/leases/${lease.id}/financial-summary/arrears`} />
            {hasPermission('finance:read') && <LeaseRentCharges leaseId={lease.id} />}
            {staff && hasPermission('finance:billing_preview') && <RentBillingPage leaseId={lease.id} />}
          </div>
        )}
        {tab === 'Documents' && (
          <>
            <p>
              Private storage is not configured. Document operations register
              metadata only.
            </p>
            {docs ? (
              docs.length ? (
                <ul>
                  {docs.map((doc) => (
                    <li
                      key={doc.id}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <span>
                        {doc.fileName} · {doc.documentType} · {doc.sizeBytes}{' '}
                        bytes
                      </span>
                      {hasPermission('lease_document:manage') && (
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() => {
                            void confirmDialog({
                              title: 'Remove metadata',
                              message: 'Remove this metadata entry?',
                              confirmText: 'Remove',
                            })
                              .then(async (confirmed) => {
                                if (confirmed) {
                                  await leaseApi.removeDocument(id, doc.id);
                                  refresh((value) => value + 1);
                                }
                              })
                              .catch((cause: unknown) =>
                                setError(message(cause))
                              );
                          }}
                        >
                          Remove metadata
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No documents.</p>
              )
            ) : (
              <p role="status">Loading document metadata…</p>
            )}
            {hasPermission('lease_document:manage') && (
              <form
                className="grid gap-3 sm:grid-cols-2"
                onSubmit={(event) => {
                  void addDocument(event);
                }}
              >
                <label>
                  Document type
                  <select
                    className="block w-full rounded border p-2"
                    name="documentType"
                  >
                    {documentTypes.map((type) => (
                      <option key={type}>{type}</option>
                    ))}
                  </select>
                </label>
                <Input
                  label="Original filename"
                  name="fileName"
                  required
                  maxLength={255}
                />
                <Input
                  label="Private storage key"
                  name="storageKey"
                  required
                  maxLength={500}
                />
                <label>
                  File type
                  <select
                    className="block w-full rounded border p-2"
                    name="contentType"
                  >
                    <option>application/pdf</option>
                    <option>image/jpeg</option>
                    <option>image/png</option>
                  </select>
                </label>
                <Input
                  label="Size in bytes"
                  name="sizeBytes"
                  type="number"
                  required
                  min={1}
                  max={10485760}
                />
                <Button type="submit" disabled={busy}>
                  Register metadata
                </Button>
              </form>
            )}
          </>
        )}
        {tab === 'Lease History' &&
          (history ? (
            <ul>
              {history.map((row) => (
                <li key={row.id}>
                  <Link to={`/leases/${row.id}`}>{row.reference}</Link> ·{' '}
                  {row.status} · {row.startDate}
                </li>
              ))}
            </ul>
          ) : (
            <p role="status">Loading lease history…</p>
          ))}
        {tab === 'Audit' &&
          (audit ? (
            audit.length ? (
              <ul>
                {audit.map((event) => (
                  <li key={event.id}>
                    {event.action} ·{' '}
                    {formatEat(event.createdAt)}
                  </li>
                ))}
              </ul>
            ) : (
              <p>No audit events.</p>
            )
          ) : (
            <p role="status">Loading audit…</p>
          ))}
      </div>
    </section>
  );
}
