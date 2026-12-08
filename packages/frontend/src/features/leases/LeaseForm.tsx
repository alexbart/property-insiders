import { EntitySelector } from '@/components/ui/EntitySelector';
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
type Choice = { id: string; name: string; reference: string | null };
function keepSelected<T extends { id: string }>(rows: T[], previous: T[], selectedId: string): T[] {
  const selected = previous.find(({ id }) => id === selectedId);
  return selected && !rows.some(({ id }) => id === selectedId) ? [selected, ...rows] : rows;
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
  const [propertySearch, setPropertySearch] = useState('');
  const [buildingSearch, setBuildingSearch] = useState('');
  const [unitSearch, setUnitSearch] = useState('');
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
    void listProperties({ search: propertySearch, limit: 100 })
      .then(({ properties: rows }) => {
        if (current) setProperties((previous) => keepSelected(rows.filter((row) => row.status !== 'ARCHIVED'), previous, propertyId));
      })
      .catch((cause: unknown) => { if (current) setError(message(cause)); });
    return () => { current = false; };
  }, [mode, propertySearch, propertyId]);

  useEffect(() => {
    if (!propertyId || mode === 'renew') return;
    let current = true;
    void buildingsApi.list(propertyId, { search: buildingSearch, limit: 100 })
      .then(({ buildings: rows }) => {
        if (current) setBuildings((previous) => keepSelected(rows.filter((row) => row.status !== 'ARCHIVED'), previous, buildingId));
      })
      .catch((cause: unknown) => { if (current) setError(message(cause)); });
    return () => { current = false; };
  }, [propertyId, buildingId, buildingSearch, mode]);

  useEffect(() => {
    if (!propertyId || mode === 'renew') return;
    let current = true;
    void unitsApi.listByProperty(propertyId, { search: unitSearch, limit: 100, ...(buildingId ? { buildingId } : {}) })
      .then(({ units: rows }) => {
        if (current) setUnits((previous) => keepSelected(rows.filter((row) =>
          !['ARCHIVED', 'INACTIVE', 'UNDER_MAINTENANCE'].includes(row.status)), previous, form.unitId));
      })
      .catch((cause: unknown) => { if (current) setError(message(cause)); });
    return () => { current = false; };
  }, [propertyId, buildingId, unitSearch, form.unitId, mode]);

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
              <EntitySelector label="Tenant" controlClass={control} required value={form.tenantId}
                selected={selectedTenant && { id: selectedTenant.id, label: selectedTenant.firstName + ' ' + selectedTenant.lastName }}
                searchLabel="Search tenants" onQueryChange={setTenantSearch}
                options={tenants.map(({ id, firstName, lastName, reference }) => ({ id, label: firstName + ' ' + lastName + ' · ' + reference }))}
                onChange={(id) => {
                  change('tenantId', id);
                  setSelectedTenant(tenants.find((tenant) => tenant.id === id));
                }} />
            </>
          )}
          {step === 1 && (
            <>
              <EntitySelector label="Property" controlClass={control} required value={propertyId}
                selected={lease?.unit.property.id === propertyId ? { id: propertyId, label: lease.unit.property.name } : undefined}
                options={properties.map(({ id, name, reference }) => ({ id, label: [reference, name].filter(Boolean).join(' · ') }))}
                onQueryChange={setPropertySearch}
                onChange={(id) => {
                  setPropertyId(id);
                  setBuildingId('');
                  setBuildingSearch('');
                  setUnitSearch('');
                  setBuildings([]);
                  setUnits([]);
                  change('unitId', '');
                }} />
              <EntitySelector key={'building-' + propertyId} label="Building (optional)" controlClass={control} value={buildingId}
                disabled={!propertyId} placeholder="All buildings and standalone units"
                selected={lease?.unit.building?.id === buildingId ? { id: buildingId, label: lease.unit.building.name } : undefined}
                options={buildings.map(({ id, name, reference }) => ({ id, label: [reference, name].filter(Boolean).join(' · ') }))}
                onQueryChange={setBuildingSearch}
                onChange={(id) => { setBuildingId(id); setUnitSearch(''); setUnits([]); change('unitId', ''); }} />
              <EntitySelector key={propertyId + '/' + buildingId} label="Unit" controlClass={control} required value={form.unitId}
                disabled={!propertyId} selected={lease?.unit.id === form.unitId ? { id: form.unitId, label: lease.unit.reference } : undefined}
                onQueryChange={setUnitSearch}
                options={unitOptions.map(({ id, reference, status }) => ({ id, label: reference + ' · ' + status }))}
                onChange={(id) => {
                  const unit = units.find((item) => item.id === id);
                  setForm((current) => ({ ...current, unitId: id, ...(unit ? { monthlyRent: String(unit.monthlyRent) } : {}) }));
                }} />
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
