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
import { unitsApi } from '@/features/units/api';
import type { Unit, UnitType, UnitStatus } from '@/features/units/types';
import { UNIT_TYPE_OPTIONS, UNIT_STATUS_OPTIONS } from '@/features/units/types';

export function UnitsPage() {
  const { propertyId, buildingId } = useParams<{ propertyId: string; buildingId?: string }>();
  const navigate = useNavigate();

  const [units, setUnits] = useState<Unit[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit] = useState(20);
  const [search, setSearch] = useState('');
  const [buildingFilter, setBuildingFilter] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<UnitType | ''>('');
  const [statusFilter, setStatusFilter] = useState<UnitStatus | ''>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchUnits = async () => {
    if (!propertyId) return;
    try {
      setLoading(true);
      let response;
      if (buildingId) {
        response = await unitsApi.listByBuilding(buildingId, {
          page,
          limit,
          search: search || undefined,
          unitType: typeFilter || undefined,
          status: statusFilter || undefined,
        });
      } else {
        response = await unitsApi.listByProperty(propertyId, {
          page,
          limit,
          search: search || undefined,
          buildingId: buildingFilter || undefined,
          unitType: typeFilter || undefined,
          status: statusFilter || undefined,
        });
      }
      setUnits(response.units);
      setTotal(response.total);
      setError(null);
    } catch (err) {
      setError('Failed to load units');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUnits();
  }, [propertyId, buildingId, page, search, buildingFilter, typeFilter, statusFilter]);

  const getStatusBadge = (status: UnitStatus) => {
    const option = UNIT_STATUS_OPTIONS.find((opt: { value: UnitStatus; label: string }) => opt.value === status);
    let variant: 'success' | 'warning' | 'default' | 'danger' = 'default';
    if (status === 'AVAILABLE') variant = 'success';
    else if (status === 'OCCUPIED') variant = 'default';
    else if (status === 'RESERVED') variant = 'warning';
    else if (status === 'UNDER_MAINTENANCE') variant = 'warning';
    else if (status === 'INACTIVE' || status === 'ARCHIVED') variant = 'default';
    return <Badge variant={variant}>{option?.label || status}</Badge>;
  };

  const getTypeLabel = (type: UnitType) => {
    const option = UNIT_TYPE_OPTIONS.find((opt: { value: UnitType; label: string }) => opt.value === type);
    return option?.label || type;
  };

  const handleCreate = () => {
    if (propertyId) {
      navigate(buildingId ? `/properties/${propertyId}/buildings/${buildingId}/units/create` : `/properties/${propertyId}/units/create`);
    }
  };

  const handleView = (unit: Unit) => {
    if (propertyId) {
      navigate(`/properties/${propertyId}/units/${unit.id}`);
    }
  };

  const handleEdit = (unit: Unit, e: React.MouseEvent) => {
    e.stopPropagation();
    if (propertyId) {
      navigate(`/properties/${propertyId}/units/${unit.id}/edit`);
    }
  };

  if (!propertyId) {
    return <div>Property ID is required</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Units</h1>
          <p className="text-gray-500">
            {buildingId ? 'Manage units for this building' : 'Manage units for this property'}
          </p>
        </div>
        <Button onClick={handleCreate} icon={<Plus className="w-4 h-4" />}>
          Add Unit
        </Button>
      </div>

      <Card className="p-4">
        <div className="flex flex-wrap gap-4">
          <div className="flex-1 min-w-[200px]">
            <Input
              placeholder="Search units..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && fetchUnits()}
            />
          </div>
          {!buildingId && (
            <Select
              value={buildingFilter}
              onChange={(e) => setBuildingFilter(e.target.value)}
              options={[{ value: '', label: 'All Buildings' }]}
              placeholder="All Buildings"
            />
          )}
          <Select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as UnitType | '')}
            options={[{ value: '', label: 'All Types' }, ...UNIT_TYPE_OPTIONS]}
          />
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as UnitStatus | '')}
            options={[{ value: '', label: 'All Statuses' }, ...UNIT_STATUS_OPTIONS]}
          />
        </div>
      </Card>

      <Card>
        {loading ? (
          <div className="p-8 text-center">Loading...</div>
        ) : error ? (
          <div className="p-8 text-center text-red-500">{error}</div>
        ) : units.length === 0 ? (
          <EmptyState
            title="No units found"
            description="Get started by adding your first unit."
            action={<Button onClick={handleCreate}>Add Unit</Button>}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Reference</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Floor</TableHead>
                    <TableHead>Bed/Bath</TableHead>
                    <TableHead>Rent</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="w-40">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {units.map((unit) => (
                    <TableRow
                      key={unit.id}
                      onClick={() => handleView(unit)}
                      className="cursor-pointer hover:bg-gray-50"
                    >
                      <TableCell className="font-medium">{unit.reference}</TableCell>
                      <TableCell>{unit.name || '—'}</TableCell>
                      <TableCell>{getTypeLabel(unit.unitType)}</TableCell>
                      <TableCell>{unit.floor ?? '—'}</TableCell>
                      <TableCell>
                        {unit.bedrooms ?? '—'} / {unit.bathrooms ?? '—'}
                      </TableCell>
                      <TableCell>
                        KES {Number(unit.monthlyRent).toLocaleString()}
                        {unit.depositAmount && ` (Dep: KES ${Number(unit.depositAmount).toLocaleString()})`}
                      </TableCell>
                      <TableCell>{getStatusBadge(unit.status)}</TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={(e) => handleEdit(unit, e)}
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
