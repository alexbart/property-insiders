import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { RegisterTable, TableHeader, TableHead, TableBody, TableRow, TableCell } from '@/components/ui/Table';
import { Input } from '@/components/ui/Input';
import { leaseApi, message, money, statuses, type LeaseListing } from './api';

export function LeaseDirectory({
  resource = '/leases',
  embedded = false,
}: {
  resource?: string;
  embedded?: boolean;
}) {
  const { hasPermission, hasRole } = useAuth();
  const [listing, setListing] = useState<LeaseListing>();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [processing, setProcessing] = useState(false);
  const [notice, setNotice] = useState('');
  const canList = hasPermission('lease:list');

  useEffect(() => {
    if (!canList) return;
    let current = true;
    setLoading(true);
    setError('');
    void leaseApi
      .list(
        { page, ...(search ? { search } : {}), ...(status ? { status } : {}) },
        resource
      )
      .then((value) => {
        if (current) setListing(value);
      })
      .catch((cause: unknown) => {
        if (current) setError(message(cause));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [resource, page, search, status, revision, canList]);

  if (!canList) return null;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1
          className={embedded ? 'text-lg font-semibold' : 'text-2xl font-bold'}
        >
          {embedded ? 'Lease history' : 'Leases'}
        </h1>
        {!embedded && hasRole('ADMIN') && (
          <>
            {hasPermission('lease:create') && (
              <Link
                className="rounded bg-primary-600 px-4 py-2 text-white"
                to="/leases/create"
              >
                New lease
              </Link>
            )}
            {hasPermission('lease:activate') && (
              <Button
                variant="outline"
                disabled={processing}
                onClick={() => {
                  setProcessing(true);
                  setNotice('');
                  void leaseApi
                    .process()
                    .then((results) => {
                      const blocked = results.filter((row) => row.blocked);
                      setNotice(
                        `Processed ${results.length - blocked.length}. ${blocked.length} blocked.${blocked.length ? ' ' + blocked.map((row) => row.blocked).join(' ') : ''}`
                      );
                      setRevision((value) => value + 1);
                    })
                    .catch((cause: unknown) => setNotice(message(cause)))
                    .finally(() => setProcessing(false));
                }}
              >
                Process due leases
              </Button>
            )}
          </>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
      <div className="flex flex-wrap gap-3">
        <Input
          label="Search leases"
          value={search}
          onChange={(event) => {
            setPage(1);
            setSearch(event.target.value);
          }}
        />
        <label>
          Status
          <select
            className="block rounded border p-2"
            value={status}
            onChange={(event) => {
              setPage(1);
              setStatus(event.target.value);
            }}
          >
            <option value="">All statuses</option>
            {statuses.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      </div>
      {loading ? (
        <p role="status">Loading leases…</p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : listing?.leases.length ? (
        <>
          <p className="text-sm text-gray-600">
            {listing.total} matching leases
          </p>
          <RegisterTable label={embedded ? 'Lease history' : 'Leases'}>
            <TableHeader>
              <TableRow>
                <TableHead>Reference</TableHead>
                <TableHead>Tenant</TableHead>
                <TableHead>Property / Unit</TableHead>
                <TableHead>Lease period</TableHead>
                <TableHead>Monthly rent</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {listing.leases.map((lease) => (
                <TableRow key={lease.id}>
                  <TableCell>
                    <Link
                      className="inline-block whitespace-nowrap font-semibold text-primary-700 hover:underline dark:text-primary-400"
                      to={`/leases/${lease.id}`}
                    >
                      {lease.reference}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {lease.tenant
                      ? `${lease.tenant.firstName} ${lease.tenant.lastName}`
                      : '—'}
                  </TableCell>
                  <TableCell>
                    <div className="font-medium">{lease.unit.property.name}</div>
                    <div className="text-gray-500 dark:text-slate-400">{lease.unit.reference}</div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {lease.startDate} to {lease.endDate ?? 'Open ended'}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{money(lease.monthlyRent)}</TableCell>
                  <TableCell>{lease.status}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </RegisterTable>
          {listing.total > listing.limit && (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </Button>
              <span>Page {page}</span>
              <Button
                variant="outline"
                disabled={page * listing.limit >= listing.total}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </>
      ) : (
        <p>No leases found.</p>
      )}
    </section>
  );
}

export function LeasesPage() {
  return <LeaseDirectory />;
}
