import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Badge } from '@/components/ui/Badge';
import { Table, TableHeader, TableBody, TableRow, TableCell, TableHead } from '@/components/ui/Table';
import { Pagination } from '@/components/ui/Pagination';
import { Search, Plus, Eye, Building2, User, Loader2 } from 'lucide-react';
import { listLandlords, type Landlord, type LandlordListParams, type LandlordListResponse } from './api';

export function LandlordsPage(): JSX.Element {
  const { hasPermission } = useAuth();
  const navigate = useNavigate();
  const [landlords, setLandlords] = useState<Landlord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'INDIVIDUAL' | 'CORPORATE' | ''>('');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'INACTIVE' | ''>('');
  const [page, setPage] = useState(1);
  const [limit] = useState(10);
  const [total, setTotal] = useState(0);

  const canRead = hasPermission('landlord:read');
  const canCreate = hasPermission('landlord:create');

  const fetchLandlords = useCallback(async () => {
    if (!canRead) return;
    try {
      setLoading(true);
      const params: LandlordListParams = { page, limit };
      if (search) params.search = search;
      if (typeFilter) params.type = typeFilter;
      if (statusFilter) params.status = statusFilter;
      const response: LandlordListResponse = await listLandlords(params);
      setLandlords(response.landlords);
      setTotal(response.total);
    } catch {
      // Error handling could be added here with a toast notification
    } finally {
      setLoading(false);
    }
  }, [canRead, page, limit, search, typeFilter, statusFilter]);

  useEffect(() => {
    fetchLandlords();
  }, [fetchLandlords]);

  if (!canRead) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <Building2 className="mx-auto h-12 w-12 text-gray-300" />
          <h3 className="mt-4 text-lg font-medium text-gray-900">Access Denied</h3>
          <p className="mt-1 text-gray-500">You don't have permission to view landlords.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Landlords</h1>
          <p className="text-gray-500">Manage landlord profiles and ownership relationships</p>
        </div>
        {canCreate && (
          <Button onClick={() => navigate('/landlords/create')}>
            <Plus className="mr-2 h-4 w-4" />
            Add Landlord
          </Button>
        )}
      </div>

      <Card>
        <div className="p-4 border-b border-gray-200">
          <div className="flex flex-col sm:flex-row gap-4">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <Input
                placeholder="Search landlords..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                className="pl-10"
              />
            </div>
            <div className="flex gap-2">
              <Select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as 'INDIVIDUAL' | 'CORPORATE' | '')}
                placeholder="All Types"
                options={[
                  { value: '', label: 'All Types' },
                  { value: 'INDIVIDUAL', label: 'Individual' },
                  { value: 'CORPORATE', label: 'Corporate' },
                ]}
                className="w-40"
              />
              <Select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'ACTIVE' | 'INACTIVE' | '')}
                placeholder="All Status"
                options={[
                  { value: '', label: 'All Status' },
                  { value: 'ACTIVE', label: 'Active' },
                  { value: 'INACTIVE', label: 'Inactive' },
                ]}
                className="w-40"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="hidden md:table-cell">Contact</TableHead>
                <TableHead className="hidden lg:table-cell">Identification</TableHead>
                <TableHead className="hidden md:table-cell">Status</TableHead>
                <TableHead className="w-32">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8">
                    <Loader2 className="mx-auto h-8 w-8 animate-spin text-gray-400" />
                  </TableCell>
                </TableRow>
              ) : landlords.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-gray-500">
                    No landlords found
                  </TableCell>
                </TableRow>
              ) : (
                landlords.map((landlord) => (
                  <TableRow key={landlord.id}>
                    <TableCell className="font-medium">{landlord.name}</TableCell>
                    <TableCell>
                      <Badge variant={landlord.type === 'CORPORATE' ? 'default' : 'secondary'}>
                        {landlord.type === 'CORPORATE' ? <Building2 className="mr-1 h-3 w-3" /> : <User className="mr-1 h-3 w-3" />}
                        {landlord.type}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-gray-500">
                      {landlord.email || landlord.phone || '—'}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell text-gray-500 text-sm">
                      {landlord.type === 'CORPORATE' ? landlord.registrationNo : landlord.identification || '—'}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <Badge variant={landlord.status === 'ACTIVE' ? 'success' : 'secondary'}>
                        {landlord.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => navigate(`/landlords/${landlord.id}`)}
                        disabled={!canRead}
                        title="View"
                      >
                        <Eye className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        {total > limit && (
          <div className="p-4 border-t border-gray-200">
            <Pagination
              currentPage={page}
              totalPages={Math.ceil(total / limit)}
              onPageChange={setPage}
            />
          </div>
        )}
      </Card>
    </div>
  );
}
