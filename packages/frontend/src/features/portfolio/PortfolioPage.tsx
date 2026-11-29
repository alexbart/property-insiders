import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useAuth } from '@/features/auth/AuthContext';
import { UNIT_TYPE_OPTIONS } from '@/features/units/types';
import {
  format,
  portfolioApi,
  reportLinks,
  title,
  type Options,
  type ReportData,
  type ReportKind,
} from './portfolio-api';

const landlordReports: ReportKind[] = [
  'properties',
  'occupancy',
  'lease-expiries',
  'ownership-projections',
];
export function ReportTable({
  data,
  kind,
}: {
  data: ReportData;
  kind: ReportKind;
}) {
  if (!data.rows.length) return <p>No matching records.</p>;
  return (
    <div className="overflow-x-auto rounded border bg-white">
      <table className="w-full text-left text-sm">
        <thead className="bg-gray-50">
          <tr>
            {data.columns.map((key) => (
              <th key={key} scope="col" className="px-3 py-2">
                {title(key)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row, index) => {
            const target =
              kind === 'lease-expiries'
                ? 'leases'
                : kind === 'landlords'
                  ? 'landlords'
                  : kind === 'tenants'
                    ? 'tenants'
                    : [
                          'properties',
                          'occupancy',
                          'rental-projections',
                          'ownership-projections',
                        ].includes(kind)
                      ? 'properties'
                      : kind === 'data-quality' &&
                          ['lease', 'tenant', 'property'].includes(
                            String(row['entity'])
                          )
                        ? `${row['entity']}s`
                        : typeof row['property_id'] === 'string' &&
                            ['units', 'vacancies', 'data-quality'].includes(
                              kind
                            )
                          ? `properties/${row['property_id']}/units`
                          : null;
            return (
              <tr key={`${row['id']}-${index}`} className="border-t">
                {data.columns.map((key) => (
                  <td key={key} className="px-3 py-2">
                    {key === 'reference' &&
                    target &&
                    typeof row['id'] === 'string' ? (
                      <Link
                        className="text-primary-700 underline"
                        to={`/${target}/${row['id']}`}
                      >
                        {format(row[key], key)}
                      </Link>
                    ) : key === 'landlord' && row[key] === null ? (
                      'Unallocated'
                    ) : (
                      format(row[key], key)
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function PortfolioPage() {
  const { reportType = 'properties' } = useParams();
  const { hasPermission, hasRole } = useAuth();
  const admin = hasRole('ADMIN');
  const landlord = hasRole('LANDLORD');
  const allowed = reportLinks.filter(
    ([kind, , permission]) =>
      hasPermission(permission) &&
      (admin || (landlord && landlordReports.includes(kind)))
  );
  const current = allowed.find(([kind]) => kind === reportType);
  const kind = current?.[0];
  const [params, setParams] = useSearchParams();
  const query = params.toString();
  const [data, setData] = useState<ReportData>();
  const [options, setOptions] = useState<Options>();
  const [error, setError] = useState('');
  const [exportError, setExportError] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(query);
    if (key !== 'page') next.delete('page');
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === 'propertyId') next.delete('buildingId');
    setParams(next, { replace: true });
  };

  useEffect(() => {
    if (!kind) return;
    let active = true;
    setLoading(true);
    setError('');
    void portfolioApi
      .report(kind, Object.fromEntries(new URLSearchParams(query)))
      .then((report) => {
        if (active) setData(report);
      })
      .catch(() => {
        if (active)
          setError(
            'Could not load this report. Check the filters and try again.'
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [kind, query]);
  const propertyId = params.get('propertyId') ?? '';
  useEffect(() => {
    if (!kind) return;
    let active = true;
    void portfolioApi
      .options(propertyId ? { propertyId } : {})
      .then((items) => {
        if (active) setOptions(items);
      })
      .catch(() => {
        if (active) setOptions(undefined);
      });
    return () => {
      active = false;
    };
  }, [kind, propertyId]);

  async function download() {
    if (!kind || !data) return;
    setExporting(true);
    setExportError('');
    try {
      const blob = await portfolioApi.export(
        kind,
        Object.fromEntries(new URLSearchParams(query))
      );
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = `${kind}-${data.businessDate}.csv`;
        link.click();
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch {
      setExportError(
        'Could not export this report. Exports are limited to 5,000 rows.'
      );
    } finally {
      setExporting(false);
    }
  }

  if (!current || !kind)
    return (
      <section>
        <h1 className="text-xl font-semibold">Portfolio</h1>
        <p>No access to this report.</p>
      </section>
    );
  const field = (
    label: string,
    key: string,
    values: Array<{ id: string; name: string }>,
    defaultLabel = 'All'
  ) => (
    <label>
      {label}
      <select
        className="block w-full rounded border bg-white p-2"
        value={params.get(key) ?? ''}
        onChange={(e) => set(key, e.target.value)}
      >
        <option value="">{defaultLabel}</option>
        {values.map((value) => (
          <option key={value.id} value={value.id}>
            {value.name}
          </option>
        ))}
      </select>
    </label>
  );
  const values = (...items: string[]) =>
    items.map((id) => ({ id, name: title(id.toLowerCase()) }));
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-bold">{current[1]}</h1>
      <nav aria-label="Portfolio reports" className="flex flex-wrap gap-2">
        {allowed.map(([value, label]) => (
          <Link
            key={value}
            to={`/portfolio/${value}`}
            aria-current={value === kind ? 'page' : undefined}
            className={
              value === kind
                ? 'rounded bg-primary-600 px-3 py-2 text-white'
                : 'rounded border px-3 py-2'
            }
          >
            {label}
          </Link>
        ))}
      </nav>
      <div className="grid gap-3 rounded border bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Input
          label="Search report"
          value={params.get('search') ?? ''}
          onChange={(event) => set('search', event.target.value)}
        />
        {field('Property', 'propertyId', options?.properties ?? [])}
        {['units', 'vacancies', 'occupancy', 'lease-expiries'].includes(kind) &&
          field('Building', 'buildingId', options?.buildings ?? [])}
        {admin && field('Landlord', 'landlordId', options?.landlords ?? [])}
        {[
          'properties',
          'occupancy',
          'rental-projections',
          'ownership-projections',
        ].includes(kind) && (
          <>
            {field(
              'Classification',
              'classification',
              values(
                'RESIDENTIAL',
                'COMMERCIAL',
                'MIXED_USE',
                'LAND',
                'INDUSTRIAL'
              )
            )}
            {field(
              'Property status',
              'propertyStatus',
              values(
                'ACTIVE',
                'INACTIVE',
                'UNDER_MAINTENANCE',
                'PENDING_VERIFICATION',
                'ARCHIVED'
              )
            )}
            <Input
              label="County"
              value={params.get('county') ?? ''}
              onChange={(e) => set('county', e.target.value)}
            />
            <Input
              label="Sub-county"
              value={params.get('subCounty') ?? ''}
              onChange={(e) => set('subCounty', e.target.value)}
            />
          </>
        )}
        {['units', 'vacancies', 'occupancy'].includes(kind) &&
          field(
            'Unit status',
            'unitStatus',
            values(
              'AVAILABLE',
              'OCCUPIED',
              'RESERVED',
              'PENDING_VACATION',
              'PENDING_INSPECTION',
              'UNDER_MAINTENANCE',
              'INACTIVE',
              'ARCHIVED'
            )
          )}
        {['units', 'vacancies', 'occupancy'].includes(kind) &&
          field(
            'Unit type',
            'unitType',
            UNIT_TYPE_OPTIONS.map(({ value, label }) => ({
              id: value,
              name: label,
            }))
          )}
        {kind === 'lease-expiries' && (
          <>
            {field(
              'Expiry window',
              'window',
              ['7', '30', '60', '90'].map((id) => ({ id, name: `${id} days` })),
              '30 days (default)'
            )}
            {field(
              'Lease status',
              'leaseStatus',
              values('ACTIVE', 'SCHEDULED')
            )}
            {field('Lease type', 'leaseType', values('FIXED_TERM', 'PERIODIC'))}
            <Input
              label="From"
              type="date"
              value={params.get('from') ?? ''}
              onChange={(e) => set('from', e.target.value)}
            />
            <Input
              label="To"
              type="date"
              value={params.get('to') ?? ''}
              onChange={(e) => set('to', e.target.value)}
            />
          </>
        )}
        {field(
          'Sort',
          'sort',
          [
            { id: 'asc', name: 'Ascending' },
            { id: 'desc', name: 'Descending' },
          ],
          'Ascending (default)'
        )}
      </div>
      {kind.includes('projections') && (
        <p className="text-sm text-gray-700">
          Gross contractual projections in KES. These figures do not represent
          rent collected or amounts payable.
        </p>
      )}
      {exportError && <p role="alert">{exportError}</p>}
      {loading ? (
        <p role="status">Loading report…</p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : (
        data && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p>
                {data.total} matching records · Nairobi business date{' '}
                {data.businessDate}
              </p>
              {hasPermission('portfolio:export') && (
                <Button
                  variant="outline"
                  disabled={exporting || !data.total}
                  onClick={() => {
                    void download();
                  }}
                >
                  Export CSV
                </Button>
              )}
            </div>
            <ReportTable data={data} kind={kind} />
            {data.total > data.limit && (
              <div className="flex items-center gap-3">
                <Button
                  variant="outline"
                  disabled={data.page <= 1}
                  onClick={() => set('page', String(data.page - 1))}
                >
                  Previous
                </Button>
                <span>
                  Page {data.page} of {Math.ceil(data.total / data.limit)}
                </span>
                <Button
                  variant="outline"
                  disabled={data.page * data.limit >= data.total}
                  onClick={() => set('page', String(data.page + 1))}
                >
                  Next
                </Button>
              </div>
            )}
          </>
        )
      )}
    </section>
  );
}
