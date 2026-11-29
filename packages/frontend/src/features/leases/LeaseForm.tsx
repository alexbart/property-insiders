import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useAuth } from '@/features/auth/AuthContext';
import { confirmDialog } from '@/lib/dialog';
import { listProperties } from '@/features/properties/api';
import { buildingsApi } from '@/features/buildings/api';
import { tenantsApi } from '@/features/tenants/api';
import { unitsApi } from '@/features/units/api';
import type { TenantSummary } from '@/features/tenants/types';
import type { Unit } from '@/features/units/types';
import {
  leaseApi,
  message,
  money,
  type Draft,
  type Lease,
  type Terms,
} from './api';

const steps = ['Tenant', 'Unit', 'Terms', 'Review'];
const empty: Draft = {
  tenantId: '',
  unitId: '',
  leaseType: 'PERIODIC',
  startDate: '',
  endDate: null,
  monthlyRent: '0',
  depositAmount: '0',
  rentDueDay: 1,
};
type Choice = { id: string; name: string };
async function options<T>(
  load: (page: number) => Promise<{ records: T[]; total: number }>
) {
  const first = await load(1);
  const all = [...first.records];
  for (let page = 2; all.length < first.total; page += 1) {
    const next = await load(page);
    if (!next.records.length) break;
    all.push(...next.records);
  }
  return all;
}

function LeaseForm({
  mode,
  lease,
}: {
  mode: 'create' | 'edit' | 'renew';
  lease?: Lease;
}) {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const [form, setForm] = useState<Draft>(() =>
    lease
      ? {
          tenantId: lease.tenantId ?? '',
          unitId: lease.unitId,
          leaseType: lease.leaseType,
          startDate: mode === 'renew' ? '' : lease.startDate,
          endDate: mode === 'renew' ? null : lease.endDate,
          monthlyRent: lease.monthlyRent,
          depositAmount: lease.depositAmount,
          rentDueDay: lease.rentDueDay,
          moveInDate: mode === 'renew' ? null : (lease.moveInDate ?? null),
          signedDate: mode === 'renew' ? null : (lease.signedDate ?? null),
          notes: lease.notes ?? null,
          terms: lease.terms ?? null,
        }
      : empty
  );
  const [step, setStep] = useState(mode === 'renew' ? 2 : 0);
  const [tenantSearch, setTenantSearch] = useState('');
  const [tenants, setTenants] = useState<TenantSummary[]>([]);
  const [selectedTenant, setSelectedTenant] = useState<
    | Pick<
        TenantSummary,
        'id' | 'firstName' | 'lastName' | 'email' | 'phoneNumber'
      >
    | undefined
  >(lease?.tenant);
  const [properties, setProperties] = useState<Choice[]>([]);
  const [propertyId, setPropertyId] = useState(lease?.unit.property.id ?? '');
  const [buildings, setBuildings] = useState<Choice[]>([]);
  const [buildingId, setBuildingId] = useState(lease?.unit.building?.id ?? '');
  const [units, setUnits] = useState<Unit[]>([]);
  const [checking, setChecking] = useState(false);
  const [availability, setAvailability] = useState<{
    available: boolean;
    reason: string | null;
  }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [draftId, setDraftId] = useState<string>();
  const change = <Key extends keyof Draft>(key: Key, value: Draft[Key]) =>
    setForm((current) => ({ ...current, [key]: value }));

  useEffect(() => {
    if (mode === 'renew') return;
    let current = true;
    void tenantsApi
      .list({ search: tenantSearch, status: 'ACTIVE', limit: 50 })
      .then(({ tenants: results }) => {
        if (current) setTenants(results);
      })
      .catch((cause: unknown) => {
        if (current) setError(message(cause));
      });
    return () => {
      current = false;
    };
  }, [tenantSearch, mode]);

  useEffect(() => {
    if (mode === 'renew') return;
    let current = true;
    void options(async (page) => {
      const { properties, total } = await listProperties({ page, limit: 100 });
      return { records: properties, total };
    })
      .then((results) => {
        if (current) setProperties(results.filter((property) => property.status !== 'ARCHIVED'));
      })
      .catch((cause: unknown) => {
        if (current) setError(message(cause));
      });
    return () => {
      current = false;
    };
  }, [mode]);

  useEffect(() => {
    if (!propertyId || mode === 'renew') return;
    let current = true;
    void Promise.all([
      options(async (page) => {
        const result = await buildingsApi.list(propertyId, {
          page,
          limit: 100,
        });
        return { records: result.buildings, total: result.total };
      }),
      options(async (page) => {
        const result = await unitsApi.listByProperty(propertyId, {
          page,
          limit: 100,
        });
        return { records: result.units, total: result.total };
      }),
    ])
      .then(([buildingRows, unitRows]) => {
        if (current) {
          setBuildings(
            buildingRows.filter((building) => building.status !== 'ARCHIVED')
          );
          setUnits(
            unitRows.filter(
              (unit) =>
                !['ARCHIVED', 'INACTIVE', 'UNDER_MAINTENANCE'].includes(
                  unit.status
                )
            )
          );
        }
      })
      .catch((cause: unknown) => {
        if (current) setError(message(cause));
      });
    return () => {
      current = false;
    };
  }, [propertyId, mode]);

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (step !== 2) {
      setStep(step + 1);
      return;
    }
    if (
      (form.leaseType === 'FIXED_TERM' && !form.endDate) ||
      (form.endDate && form.endDate < form.startDate)
    ) {
      setError('Choose an end date on or after the start date.');
      return;
    }
    setChecking(true);
    setAvailability(undefined);
    try {
      setAvailability(
        await leaseApi.availability({
          unitId: form.unitId,
          startDate: form.startDate,
          endDate: form.endDate,
          ...(mode === 'edit' && lease ? { leaseId: lease.id } : {}),
          ...(mode === 'renew' && lease
            ? { previousLeaseId: lease.id }
            : lease?.previousLeaseId
              ? { previousLeaseId: lease.previousLeaseId }
              : {}),
        })
      );
      setStep(3);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setChecking(false);
    }
  }

  async function save(commit: boolean) {
    if (
      commit &&
      !(await confirmDialog({
        title: 'Commit lease',
        message: 'Save and commit the lease for the selected tenant and dates?',
        confirmText: 'Commit',
      }))
    )
      return;
    setBusy(true);
    setError('');
    try {
      const { tenantId, unitId, ...terms }: Draft = form;
      const payload: Terms = terms;
      const result = draftId
        ? await leaseApi.edit(draftId, form)
        : mode === 'renew' && lease
          ? await leaseApi.renew(lease.id, payload)
          : mode === 'edit' && lease
            ? await leaseApi.edit(lease.id, form)
            : await leaseApi.create({ tenantId, unitId, ...payload });
      setDraftId(result.id);
      if (commit) await leaseApi.action(result.id, 'activate');
      navigate(`/leases/${result.id}`);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  const control = 'block w-full rounded border border-gray-300 bg-white p-2';
  const unitOptions = units.filter(
    (unit) => !buildingId || unit.buildingId === buildingId
  );
  return (
    <section className="space-y-4">
      <Link
        to={lease ? `/leases/${lease.id}` : '/leases'}
        className="text-primary-700"
      >
        Back to {lease ? 'lease' : 'leases'}
      </Link>
      <h1 className="text-2xl font-bold">
        {mode === 'renew'
          ? 'Renew lease'
          : mode === 'edit'
            ? 'Edit draft'
            : 'Register new lease'}
      </h1>
      <ol
        aria-label="Lease registration steps"
        className="flex flex-wrap gap-4"
      >
        {steps.map((name, index) => (
          <li
            key={name}
            aria-current={index === step ? 'step' : undefined}
            className={index === step ? 'font-bold' : 'text-gray-600'}
          >
            {name}
          </li>
        ))}
      </ol>
      {error && (
        <p role="alert" className="text-red-700">
          {error}{' '}
          {draftId && <Link to={`/leases/${draftId}`}>Open saved draft</Link>}
        </p>
      )}
      {step < 3 ? (
        <form
          className="grid gap-4 rounded border bg-white p-4"
          onSubmit={(event) => {
            void review(event);
          }}
        >
          {step === 0 && (
            <>
              <Input
                label="Search tenants"
                value={tenantSearch}
                onChange={(event) => setTenantSearch(event.target.value)}
              />
              <label>
                Tenant
                <select
                  className={control}
                  required
                  value={form.tenantId}
                  onChange={(event) => {
                    change('tenantId', event.target.value);
                    setSelectedTenant(
                      tenants.find((tenant) => tenant.id === event.target.value)
                    );
                  }}
                >
                  <option value="">Select tenant</option>
                  {selectedTenant &&
                    !tenants.some(
                      (tenant) => tenant.id === selectedTenant.id
                    ) && (
                      <option value={selectedTenant.id}>
                        {selectedTenant.firstName} {selectedTenant.lastName}
                      </option>
                    )}
                  {tenants.map((tenant) => (
                    <option key={tenant.id} value={tenant.id}>
                      {tenant.firstName} {tenant.lastName} · {tenant.reference}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {step === 1 && (
            <>
              <label>
                Property
                <select
                  className={control}
                  required
                  value={propertyId}
                  onChange={(event) => {
                    setPropertyId(event.target.value);
                    setBuildingId('');
                    setBuildings([]);
                    setUnits([]);
                    change('unitId', '');
                  }}
                >
                  <option value="">Select property</option>
                  {properties.map((property) => (
                    <option key={property.id} value={property.id}>
                      {property.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Building (optional)
                <select
                  className={control}
                  value={buildingId}
                  onChange={(event) => {
                    setBuildingId(event.target.value);
                    change('unitId', '');
                  }}
                >
                  <option value="">All buildings and standalone units</option>
                  {buildings.map((building) => (
                    <option key={building.id} value={building.id}>
                      {building.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Unit
                <select
                  className={control}
                  required
                  value={form.unitId}
                  onChange={(event) => {
                    const unit = units.find(
                      (item) => item.id === event.target.value
                    );
                    setForm((current) => ({
                      ...current,
                      unitId: event.target.value,
                      ...(unit
                        ? { monthlyRent: String(unit.monthlyRent) }
                        : {}),
                    }));
                  }}
                >
                  <option value="">Select unit</option>
                  {unitOptions.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.reference} · {unit.status}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-sm text-gray-600">
                Availability is checked against the dates you enter in Terms.
              </p>
            </>
          )}
          {step === 2 && (
            <div className="grid gap-4 md:grid-cols-2">
              <label>
                Lease type
                <select
                  className={control}
                  value={form.leaseType}
                  onChange={(event) =>
                    change(
                      'leaseType',
                      event.target.value === 'FIXED_TERM'
                        ? 'FIXED_TERM'
                        : 'PERIODIC'
                    )
                  }
                >
                  <option value="PERIODIC">Periodic</option>
                  <option value="FIXED_TERM">Fixed-term</option>
                </select>
              </label>
              <Input
                label="Start date"
                type="date"
                required
                value={form.startDate}
                onChange={(event) => change('startDate', event.target.value)}
              />
              <Input
                label="End date"
                type="date"
                required={form.leaseType === 'FIXED_TERM'}
                min={form.startDate}
                value={form.endDate ?? ''}
                onChange={(event) =>
                  change('endDate', event.target.value || null)
                }
              />
              <Input
                label="Monthly rent (KES)"
                type="number"
                min="0"
                max="9999999999.99"
                step="0.01"
                required
                value={form.monthlyRent}
                onChange={(event) => change('monthlyRent', event.target.value)}
              />
              <Input
                label="Deposit (KES)"
                type="number"
                min="0"
                max="9999999999.99"
                step="0.01"
                required
                value={form.depositAmount}
                onChange={(event) =>
                  change('depositAmount', event.target.value)
                }
              />
              <Input
                label="Rent due day"
                type="number"
                min="1"
                max="31"
                required
                value={form.rentDueDay || ''}
                onChange={(event) =>
                  change('rentDueDay', Number(event.target.value))
                }
              />
              <Input
                label="Move-in date (optional)"
                type="date"
                value={form.moveInDate ?? ''}
                onChange={(event) =>
                  change('moveInDate', event.target.value || null)
                }
              />
              <Input
                label="Signing date (optional)"
                type="date"
                value={form.signedDate ?? ''}
                onChange={(event) =>
                  change('signedDate', event.target.value || null)
                }
              />
              <label>
                Contractual terms
                <textarea
                  className={control}
                  maxLength={10000}
                  value={form.terms ?? ''}
                  onChange={(event) =>
                    change('terms', event.target.value || null)
                  }
                />
              </label>
              <label>
                Internal notes
                <textarea
                  className={control}
                  maxLength={2000}
                  value={form.notes ?? ''}
                  onChange={(event) =>
                    change('notes', event.target.value || null)
                  }
                />
              </label>
            </div>
          )}
          <div className="flex gap-3">
            {step > 0 && mode !== 'renew' && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setStep(step - 1)}
              >
                Back
              </Button>
            )}
            <Button type="submit" disabled={checking}>
              {step === 2 ? 'Review lease' : 'Next'}
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-3 rounded border bg-white p-4">
          <h2 className="font-semibold">Review lease</h2>
          <p>
            {selectedTenant?.firstName} {selectedTenant?.lastName} ·{' '}
            {selectedTenant?.email ?? selectedTenant?.phoneNumber}
          </p>
          <p>
            {properties.find((property) => property.id === propertyId)?.name ??
              lease?.unit.property.name}{' '}
            ·{' '}
            {buildings.find((building) => building.id === buildingId)?.name ??
              (mode === 'renew'
                ? lease?.unit.building?.name
                : 'No building')}{' '}
            ·{' '}
            {units.find((unit) => unit.id === form.unitId)?.reference ??
              lease?.unit.reference}
          </p>
          <p>
            {form.leaseType} · {form.startDate} to{' '}
            {form.endDate ?? 'Open ended'}
          </p>
          <p>
            {money(form.monthlyRent)} monthly · {money(form.depositAmount)}{' '}
            deposit · Due day {form.rentDueDay}
          </p>
          <p role="status">
            {availability?.available
              ? 'Unit available for the proposed period.'
              : availability?.reason}
          </p>
          <p>Supporting document metadata can be attached after saving.</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setStep(2)}
            >
              Back
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                void save(false);
              }}
            >
              Save Draft
            </Button>
            {hasPermission('lease:activate') && (
              <Button
                type="button"
                disabled={busy || !availability?.available}
                onClick={() => {
                  void save(true);
                }}
              >
                Activate or schedule
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function ExistingLeaseForm({ mode }: { mode: 'edit' | 'renew' }) {
  const { id = '' } = useParams();
  const [lease, setLease] = useState<Lease>();
  const [error, setError] = useState('');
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
  }, [id]);
  return error ? (
    <p role="alert">{error}</p>
  ) : lease ? (
    <LeaseForm key={lease.id} mode={mode} lease={lease} />
  ) : (
    <p role="status">Loading lease…</p>
  );
}
export const LeaseCreatePage = () => <LeaseForm mode="create" />;
export const LeaseEditPage = () => <ExistingLeaseForm mode="edit" />;
export const LeaseRenewalPage = () => <ExistingLeaseForm mode="renew" />;
