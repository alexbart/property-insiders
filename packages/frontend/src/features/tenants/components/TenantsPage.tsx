import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import {
  RegisterTable,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '@/components/ui/Table';
import { Badge } from '@/components/ui/Badge';
import { Pagination } from '@/components/ui/Pagination';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { tenantsApi } from '@/features/tenants/api';
import type { TenantSummary, TenantStatus } from '@/features/tenants/types';
import { TENANT_STATUS_OPTIONS } from '@/features/tenants/types';

export function TenantsPage() {
  const navigate = useNavigate();

  const [tenants, setTenants] = useState<TenantSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit] = useState(20);
  const [sort, setSort] = useState<'newest' | 'name'>('newest');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<TenantStatus | ''>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchTenants = async () => {
    try {
      setLoading(true);
      const params: {
        page: number;
        limit: number;
        search?: string;
        status?: TenantStatus;
        sort: 'newest' | 'name';
      } = {
        page,
        limit,
        sort,
      };
      if (search) params.search = search;
      if (statusFilter) params.status = statusFilter;
      const response = await tenantsApi.list(params);
      setTenants(response.tenants);
      setTotal(response.total);
      setError(null);
    } catch (err) {
      setError('Failed to load tenants');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTenants();
  }, [page, search, statusFilter, sort]);

  const getStatusBadge = (status: TenantStatus) => {
    const option = TENANT_STATUS_OPTIONS.find(
      (opt: { value: TenantStatus; label: string }) => opt.value === status
    );
    let variant: 'success' | 'warning' | 'default' | 'danger' = 'default';
    if (status === 'ACTIVE') variant = 'success';
    else if (status === 'INACTIVE') variant = 'default';
    else if (status === 'BLACKLISTED') variant = 'danger';
    else if (status === 'ARCHIVED') variant = 'default';
    return <Badge variant={variant}>{option?.label || status}</Badge>;
  };

  const handleCreate = () => {
    navigate('/tenants/create');
  };

  const handleView = (tenant: TenantSummary) => {
    navigate(`/tenants/${tenant.id}`);
  };

  const handleEdit = (tenant: TenantSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    navigate(`/tenants/${tenant.id}/edit`);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Tenants</h1>
          <p className="text-gray-500 dark:text-slate-400">Manage tenant records</p>
        </div>
        <Button onClick={handleCreate} icon={<Plus className="w-4 h-4" />}>
          Add Tenant
        </Button>
      </div>

      <Card className="p-4">
        <div className="flex flex-wrap gap-4">
          <div className="flex-1 min-w-[200px]">
            <Input
              placeholder="Search tenants..."
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              onKeyDown={(e) => e.key === 'Enter' && fetchTenants()}
              leftIcon={<Search className="w-4 h-4" />}
            />
          </div>
          <Select
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value as TenantStatus | '');
            }}
            options={[
              { value: '', label: 'All Statuses' },
              ...TENANT_STATUS_OPTIONS,
            ]}
          />
          <Select
            label="Sort tenants"
            value={sort}
            onChange={(event) => {
              setPage(1);
              setSort(event.target.value === 'name' ? 'name' : 'newest');
            }}
            options={[
              { value: 'newest', label: 'Newest first' },
              { value: 'name', label: 'Last name' },
            ]}
          />
        </div>
      </Card>

      <Card>
        {loading ? (
          <div className="p-8 text-center">Loading...</div>
        ) : error ? (
          <div className="p-8 text-center text-red-500">{error}</div>
        ) : tenants.length === 0 ? (
          <EmptyState
            title="No tenants found"
            description="Get started by adding your first tenant."
            action={<Button onClick={handleCreate}>Add Tenant</Button>}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <RegisterTable label="Tenants">
                <TableHeader>
                  <TableRow>
                    <TableHead>Reference</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Phone</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>ID Type</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="w-40">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tenants.map((tenant) => (
                    <TableRow
                      key={tenant.id}
                      onClick={() => handleView(tenant)}
                      className="cursor-pointer"
                    >
                      <TableCell className="font-medium">
                        {tenant.reference}
                      </TableCell>
                      <TableCell>
                        {tenant.firstName}{' '}
                        {tenant.middleName ? `${tenant.middleName} ` : ''}
                        {tenant.lastName}
                      </TableCell>
                      <TableCell>{tenant.phoneNumber}</TableCell>
                      <TableCell>{tenant.email || '—'}</TableCell>
                      <TableCell>{tenant.identificationType?.replace(/_/g, ' ') || '—'}</TableCell>
                      <TableCell>{getStatusBadge(tenant.status)}</TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={(e) => handleEdit(tenant, e)}
                        >
                          Edit
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </RegisterTable>
            </div>
            <Pagination
              currentPage={page}
              totalPages={Math.ceil(total / limit)}
              onPageChange={setPage}
            />
          </>
        )}
      </Card>
    </div>
  );
}
