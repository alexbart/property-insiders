import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table';
import { Badge } from '@/components/ui/Badge';
import { Pagination } from '@/components/ui/Pagination';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { buildingsApi } from '@/features/buildings/api';
import type { Building, BuildingStatus } from '@/features/buildings/types';
import { BUILDING_STATUS_OPTIONS } from '@/features/buildings/types';

export function BuildingsPage() {
  const { propertyId } = useParams<{ propertyId: string }>();
  const navigate = useNavigate();

  const [buildings, setBuildings] = useState<Building[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit] = useState(20);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<BuildingStatus | ''>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchBuildings = async () => {
    if (!propertyId) return;
    try {
      setLoading(true);
      const response = await buildingsApi.list(propertyId, {
        page,
        limit,
        search: search || undefined,
        status: statusFilter || undefined,
      });
      setBuildings(response.buildings);
      setTotal(response.total);
      setError(null);
    } catch (err) {
      setError('Failed to load buildings');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBuildings();
  }, [propertyId, page, search, statusFilter]);

  const getStatusBadge = (status: BuildingStatus) => {
    const option = BUILDING_STATUS_OPTIONS.find((opt: { value: BuildingStatus; label: string }) => opt.value === status);
    const variant = status === 'ACTIVE' ? 'success' : status === 'ARCHIVED' ? 'default' : 'warning';
    return <Badge variant={variant}>{option?.label || status}</Badge>;
  };

  const handleCreate = () => {
    if (propertyId) {
      navigate(`/properties/${propertyId}/buildings/create`);
    }
  };

  const handleView = (building: Building) => {
    if (propertyId) {
      navigate(`/properties/${propertyId}/buildings/${building.id}`);
    }
  };

  const handleEdit = (building: Building, e: React.MouseEvent) => {
    e.stopPropagation();
    if (propertyId) {
      navigate(`/properties/${propertyId}/buildings/${building.id}/edit`);
    }
  };

  if (!propertyId) {
    return <div>Property ID is required</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Buildings</h1>
          <p className="text-gray-500">Manage buildings for this property</p>
        </div>
        <Button onClick={handleCreate} icon={<Plus className="w-4 h-4" />}>
          Add Building
        </Button>
      </div>

      <Card className="p-4">
        <div className="flex flex-wrap gap-4">
          <div className="flex-1 min-w-[200px]">
            <Input
              placeholder="Search buildings..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && fetchBuildings()}
            />
          </div>
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as BuildingStatus | '')}
            options={[{ value: '', label: 'All Statuses' }, ...BUILDING_STATUS_OPTIONS]}
          />
        </div>
      </Card>

      <Card>
        {loading ? (
          <div className="p-8 text-center">Loading...</div>
        ) : error ? (
          <div className="p-8 text-center text-red-500">{error}</div>
        ) : buildings.length === 0 ? (
          <EmptyState
            title="No buildings found"
            description="Get started by adding your first building."
            action={<Button onClick={handleCreate}>Add Building</Button>}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Reference</TableHead>
                    <TableHead>Floors</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Units</TableHead>
                    <TableHead className="w-40">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {buildings.map((building) => (
                    <TableRow
                      key={building.id}
                      onClick={() => handleView(building)}
                      className="cursor-pointer hover:bg-gray-50"
                    >
                      <TableCell className="font-medium">{building.name}</TableCell>
                      <TableCell>{building.reference || '—'}</TableCell>
                      <TableCell>{building.floors ?? '—'}</TableCell>
                      <TableCell>{getStatusBadge(building.status)}</TableCell>
                      <TableCell>
                        {building.unitCount ?? 0} ({building.activeUnitCount ?? 0} active)
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={(e) => handleEdit(building, e)}
                        >
                          Edit
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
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
