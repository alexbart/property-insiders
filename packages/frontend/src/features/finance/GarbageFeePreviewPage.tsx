import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/features/auth/AuthContext';
import { message } from '@/features/leases/api';
import { apiClient } from '@/lib/api';

const endpoint = '/finance/garbage-fee';
type Property = {
  id: string;
  name: string;
  reference: string;
  garbageFeeStartMonth: string | null;
};
type Preview = {
  month: string;
  monthDays: number;
  calculatedAt: string;
  provisional: boolean;
  monthlyAmount: string;
  rows: Array<{
    unitId: string;
    unitReference: string;
    vacantDays: number | null;
    vacantEstimate: string | null;
    tenantEstimate: string | null;
    reviewReason: string | null;
    allocations: Array<{
      leaseReference: string;
      days: number;
      estimate: string;
    }>;
  }>;
};
const displayAmount = (amount: string | null) =>
  amount === null ? '—' : 'KES ' + amount;

export function GarbageFeePreviewPage() {
  const { hasPermission } = useAuth();
  const [properties, setProperties] = useState<Property[]>([]);
  const [loading, setLoading] = useState(true);
  const [propertyId, setPropertyId] = useState('');
  const [month, setMonth] = useState(() =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Nairobi',
      year: 'numeric',
      month: '2-digit',
    }).format(new Date()),
  );
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmOptIn, setConfirmOptIn] = useState(false);
  const property = properties.find((item) => item.id === propertyId);

  useEffect(() => {
    let active = true;
    void apiClient
      .get<{ properties: Property[] }>(endpoint + '/properties')
      .then(
        ({ data }) => {
          if (active) setProperties(data.properties);
        },
        (cause: unknown) => {
          if (active) setError(message(cause));
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function clearResult() {
    setPreview(undefined);
    setError('');
    setConfirmOptIn(false);
  }

  async function optIn() {
    setBusy(true);
    setError('');
    try {
      const { data } = await apiClient.put<{ startMonth: string }>(
        endpoint + '/opt-in',
        { propertyId, month },
      );
      setProperties((items) =>
        items.map((item) =>
          item.id === propertyId
            ? { ...item, garbageFeeStartMonth: data.startMonth }
            : item,
        ),
      );
      setConfirmOptIn(false);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function calculate() {
    setBusy(true);
    clearResult();
    try {
      const { data } = await apiClient.get<Preview>(endpoint + '/preview', {
        params: { propertyId, month },
      });
      setPreview(data);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <Link className="underline" to="/finance">
        Back to finance
      </Link>
      <h1 className="text-2xl font-semibold">Garbage fee preview</h1>
      <p>
        Estimate KES 200.00 per occupied unit per month. Vacant usage is shown
        separately. No charges are posted.
      </p>
      <form
        className="flex flex-wrap items-end gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void calculate();
        }}
      >
        <label>
          Residential property
          <select
            className="block rounded border p-2"
            required
            disabled={busy || loading}
            value={propertyId}
            onChange={(event) => {
              setPropertyId(event.target.value);
              clearResult();
            }}
          >
            <option value="">
              {loading ? 'Loading properties…' : 'Select a property'}
            </option>
            {properties.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} ({item.reference})
              </option>
            ))}
          </select>
        </label>
        <label>
          Billing month
          <input
            className="block rounded border p-2"
            type="month"
            required
            min="2000-01"
            max="9999-12"
            disabled={busy}
            value={month}
            onChange={(event) => {
              setMonth(event.target.value);
              clearResult();
            }}
          />
        </label>
        <Button
          type="submit"
          disabled={
            busy ||
            !month ||
            !property?.garbageFeeStartMonth ||
            month < property.garbageFeeStartMonth
          }
        >
          Preview fee
        </Button>
      </form>
      {property &&
        (property.garbageFeeStartMonth ? (
          <p>Opted in from {property.garbageFeeStartMonth}.</p>
        ) : (
          <div className="space-y-2">
            <p>This property has not opted in.</p>
            {hasPermission('property:update') &&
              (confirmOptIn ? (
                <div className="space-y-2">
                  <p>
                    Confirm {month} as the recorded first preview month for{' '}
                    {property.name}.
                  </p>
                  <Button onClick={() => void optIn()} disabled={busy}>
                    Confirm opt-in
                  </Button>{' '}
                  <Button
                    variant="outline"
                    onClick={() => setConfirmOptIn(false)}
                    disabled={busy}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button
                  variant="outline"
                  disabled={busy || !month}
                  onClick={() => setConfirmOptIn(true)}
                >
                  Opt in from selected month
                </Button>
              ))}
          </div>
        ))}
      {busy && <p role="status">Working…</p>}
      {error && <p role="alert">{error}</p>}
      {preview && (
        <section className="space-y-2" aria-label="Preview results">
          <p>
            {preview.month} · {preview.monthDays} days ·{' '}
            {preview.provisional ? 'Provisional' : 'Historical estimate'}
          </p>
          <p>
            Calculated{' '}
            {new Date(preview.calculatedAt).toLocaleString('en-KE', {
              timeZone: 'Africa/Nairobi',
            })}{' '}
            (Nairobi)
          </p>
          {preview.rows.length === 0 ? (
            <p>No units for this month.</p>
          ) : (
            <div className="overflow-x-auto rounded border">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    {[
                      'Unit',
                      'Lease and occupied days',
                      'Vacant days',
                      'Tenant estimate',
                      'Unallocated vacancy',
                      'Review',
                    ].map((label) => (
                      <th scope="col" className="p-3" key={label}>
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row) => (
                    <tr key={row.unitId} className="border-t align-top">
                      <th scope="row" className="p-3">
                        {row.unitReference}
                      </th>
                      <td className="p-3">
                        {row.allocations.length ? (
                          <ul>
                            {row.allocations.map((item) => (
                              <li key={item.leaseReference}>
                                {item.leaseReference} · {item.days} days ·{' '}
                                {displayAmount(item.estimate)}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="p-3">{row.vacantDays ?? '—'}</td>
                      <td className="p-3">
                        {displayAmount(row.tenantEstimate)}
                      </td>
                      <td className="p-3">
                        {displayAmount(row.vacantEstimate)}
                      </td>
                      <td className="p-3">{row.reviewReason ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </section>
  );
}
