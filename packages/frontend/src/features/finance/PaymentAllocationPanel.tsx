import { useEffect, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { Link } from 'react-router-dom';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { tenantsApi } from '@/features/tenants/api';
import { useAuth } from '@/features/auth/AuthContext';

type Charge = {
  id: string;
  reference: string;
  leaseId: string;
  dueDate: string;
  outstanding: string;
  suggested: string;
};
type Eligible = {
  available: string;
  page: number;
  hasNext: boolean;
  rows: Charge[];
};
type Selected = { charge: Charge; amount: string };
type Preview = {
  fingerprint: string;
  remaining: string;
  rows: Array<{
    rentChargeId: string;
    reference: string;
    outstandingBefore: string;
    amount: string;
    outstandingAfter: string;
  }>;
};
type History = {
  page: number;
  hasNext: boolean;
  rows: Array<{
    id: string;
    reference: string;
    rentChargeId: string | null;
    amount: string;
    effectiveDate: string;
    reversal: { reference: string } | null;
  }>;
};
const field = 'block w-full rounded border px-2 py-1';
const errorText = (error: unknown) =>
  isAxiosError<{ error?: { message?: string } }>(error)
    ? (error.response?.data?.error?.message ?? 'The allocation request failed.')
    : 'The allocation request failed.';
function minor(value: string) {
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(value)) return null;
  const [units, cents = ''] = value.split('.');
  return BigInt(units!) * 100n + BigInt(cents.padEnd(2, '0'));
}

export function PaymentAllocationPanel({
  paymentId,
  available,
  onPosted,
}: {
  paymentId: string;
  available: string;
  onPosted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [tenantSearch, setTenantSearch] = useState('');
  const [tenants, setTenants] = useState<Array<{ id: string; label: string }>>(
    [],
  );
  const [tenantId, setTenant] = useState('');
  const [chargeSearch, setChargeSearch] = useState('');
  const [eligible, setEligible] = useState<Eligible>();
  const [selected, setSelected] = useState<Selected[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const requestKey = useRef('');
  const posting = useRef(false);
  const base = `/finance/payments/${paymentId}/allocations`;
  const sum = selected.reduce(
    (total, { amount }) => total + (minor(amount) ?? 0n),
    0n,
  );
  const invalid =
    selected.some(({ amount, charge }) => {
      const parsed = minor(amount);
      return (
        parsed === null ||
        parsed <= 0n ||
        parsed > (minor(charge.outstanding) ?? 0n)
      );
    }) || sum > (minor(eligible?.available ?? available) ?? 0n);
  const draft = {
    tenantId,
    items: selected.map(({ charge, amount }) => ({
      rentChargeId: charge.id,
      amount,
    })),
  };
  function select(items: Selected[]) {
    setSelected(items);
    setPreview(undefined);
    setConfirmed(false);
    setSuccess('');
  }
  async function findTenants() {
    setBusy(true);
    setError('');
    try {
      const response = await tenantsApi.list({
        search: tenantSearch,
        limit: 20,
      });
      setTenants(
        response.tenants.map((tenant) => ({
          id: tenant.id,
          label: `${tenant.reference} · ${tenant.firstName} ${tenant.lastName}`,
        })),
      );
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }
  async function findCharges(page = 1) {
    setBusy(true);
    setError('');
    try {
      const response = await apiClient.get<Eligible>(
        base + '/eligible-charges',
        { params: { tenantId, page, search: chargeSearch } },
      );
      setEligible(response.data);
    } catch (failure) {
      setEligible(undefined);
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }
  async function review() {
    setBusy(true);
    setError('');
    setPreview(undefined);
    setConfirmed(false);
    try {
      const response = await apiClient.post<Preview>(base + '/preview', draft);
      requestKey.current = crypto.randomUUID();
      setPreview(response.data);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }
  async function post() {
    if (!preview || !confirmed || posting.current) return;
    posting.current = true;
    setBusy(true);
    setError('');
    try {
      const response = await apiClient.post<{ remaining: string }>(
        base,
        { ...draft, fingerprint: preview.fingerprint, confirmed: true },
        { headers: { 'Idempotency-Key': requestKey.current } },
      );
      select([]);
      setEligible(undefined);
      setSuccess(
        `Allocation posted. KES ${response.data.remaining} remains unallocated.`,
      );
      onPosted();
    } catch (failure) {
      setError(errorText(failure));
      if (isAxiosError(failure) && failure.response?.status === 409) {
        setPreview(undefined);
        setConfirmed(false);
      }
    } finally {
      setBusy(false);
      posting.current = false;
    }
  }
  return (
    <section className="space-y-3">
      {!open && (minor(available) ?? 0n) > 0n && (
        <Button onClick={() => setOpen(true)}>Allocate payment</Button>
      )}
      {open && (
        <>
          <h2 className="text-lg font-semibold">Allocate payment</h2>
          <p>Available funds KES {eligible?.available ?? available}</p>
          <fieldset disabled={busy} className="flex flex-wrap items-end gap-3">
            <label>
              Find tenant{' '}
              <input
                className={field}
                value={tenantSearch}
                onChange={(e) => setTenantSearch(e.target.value)}
              />
            </label>
            <Button
              variant="outline"
              disabled={!tenantSearch.trim()}
              onClick={() => void findTenants()}
            >
              Search tenants
            </Button>
            <label>
              Verified tenant{' '}
              <select
                className={field}
                value={tenantId}
                onChange={(e) => {
                  setTenant(e.target.value);
                  setEligible(undefined);
                  select([]);
                }}
              >
                <option value="">Select tenant</option>
                {tenants.map((tenant) => (
                  <option key={tenant.id} value={tenant.id}>
                    {tenant.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Charge or lease reference{' '}
              <input
                className={field}
                value={chargeSearch}
                onChange={(e) => setChargeSearch(e.target.value)}
              />
            </label>
            <Button
              variant="outline"
              disabled={!tenantId}
              onClick={() => void findCharges()}
            >
              Find eligible charges
            </Button>
          </fieldset>
          {eligible && (
            <>
              {eligible.rows.length === 0 && (
                <p>No outstanding posted rent charges match.</p>
              )}
              {eligible.page === 1 &&
                eligible.rows.some(
                  (charge) => (minor(charge.suggested) ?? 0n) > 0n,
                ) && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      select(
                        eligible.rows
                          .filter(
                            (charge) => (minor(charge.suggested) ?? 0n) > 0n,
                          )
                          .map((charge) => ({
                            charge,
                            amount: charge.suggested,
                          })),
                      )
                    }
                  >
                    Suggest oldest due first
                  </Button>
                )}
              <ul>
                {eligible.rows.map((charge) => (
                  <li key={charge.id} className="py-1">
                    <label>
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={selected.some(
                          (row) => row.charge.id === charge.id,
                        )}
                        onChange={(event) =>
                          select(
                            event.target.checked
                              ? [...selected, { charge, amount: '' }]
                              : selected.filter(
                                  (row) => row.charge.id !== charge.id,
                                ),
                          )
                        }
                      />
                      {charge.reference} · Due {charge.dueDate} · KES{' '}
                      {charge.outstanding} outstanding
                    </label>
                  </li>
                ))}
              </ul>
              <div className="flex gap-3">
                <Button
                  variant="outline"
                  disabled={busy || eligible.page <= 1}
                  onClick={() => void findCharges(eligible.page - 1)}
                >
                  Previous charges
                </Button>
                <Button
                  variant="outline"
                  disabled={busy || !eligible.hasNext}
                  onClick={() => void findCharges(eligible.page + 1)}
                >
                  Next charges
                </Button>
              </div>
            </>
          )}
          {selected.map((row) => (
            <label key={row.charge.id} className="block max-w-xs">
              KES to {row.charge.reference}
              <input
                className={field}
                inputMode="decimal"
                disabled={busy}
                value={row.amount}
                onChange={(e) =>
                  select(
                    selected.map((item) =>
                      item.charge.id === row.charge.id
                        ? { ...item, amount: e.target.value }
                        : item,
                    ),
                  )
                }
              />
            </label>
          ))}
          {!!selected.length && invalid && (
            <p>
              Enter positive KES amounts within the charge and payment balances.
            </p>
          )}
          <Button
            disabled={
              busy || !selected.length || selected.length > 25 || invalid
            }
            onClick={() => void review()}
          >
            Preview allocation
          </Button>
          {preview && (
            <section className="rounded border p-3">
              <h3 className="font-semibold">Allocation preview</h3>
              <ul>
                {preview.rows.map((row) => (
                  <li key={row.rentChargeId}>
                    {row.reference} · KES {row.amount} allocated · KES{' '}
                    {row.outstandingAfter} outstanding
                  </li>
                ))}
              </ul>
              <p>KES {preview.remaining} will remain unallocated.</p>
              <label className="block">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />{' '}
                I verified the tenant and these allocations.
              </label>
              <Button disabled={busy || !confirmed} onClick={() => void post()}>
                Confirm allocation
              </Button>
            </section>
          )}
          {busy && <p role="status">Processing allocation request…</p>}
        </>
      )}
      {success && <p role="status">{success}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function PaymentAllocationHistory({
  paymentId,
  revision,
}: {
  paymentId: string;
  revision: number;
}) {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('finance:allocation_read');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<History>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!canRead) return;
    let active = true;
    void apiClient
      .get<History>(`/finance/payments/${paymentId}/allocations`, {
        params: { page },
      })
      .then(
        ({ data }) => {
          if (active) {
            setData(data);
            setError('');
          }
        },
        (failure: unknown) => {
          if (active) setError(errorText(failure));
        },
      );
    return () => {
      active = false;
    };
  }, [paymentId, page, revision, canRead]);
  if (!canRead) return null;
  return (
    <section>
      <h2 className="text-lg font-semibold">Allocation history</h2>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading allocations…</p>}
      {data?.rows.length === 0 && <p>No allocations posted.</p>}
      <ul>
        {data?.rows.map((row) => (
          <li key={row.id}>
            {row.rentChargeId ? (
              <Link
                className="underline"
                to={`/finance?rentCharge=${row.rentChargeId}`}
              >
                {row.reference}
              </Link>
            ) : (
              row.reference
            )}{' '}
            · KES {row.amount} · {row.effectiveDate.slice(0, 10)}
            {row.reversal ? ' · Reversed' : ''}
          </li>
        ))}
      </ul>
      {data && (
        <div className="flex gap-3">
          <Button
            variant="outline"
            disabled={data.page <= 1}
            onClick={() => setPage(data.page - 1)}
          >
            Previous allocations
          </Button>
          <Button
            variant="outline"
            disabled={!data.hasNext}
            onClick={() => setPage(data.page + 1)}
          >
            Next allocations
          </Button>
        </div>
      )}
    </section>
  );
}
