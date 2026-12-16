import { formatEat } from '@/lib/format-eat';
import { UnitLeaseHandover } from '@/features/leases/UnitLeaseHandover';
import { LeaseDirectory } from '@/features/leases/LeasesPage';
import { useState, useEffect } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { showWaterMeterLinks } from '@/features/water-meters/WaterMetersPage';
import { ArrowLeft, Edit, Trash2, Bed, Bath, DollarSign, Building2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { unitsApi } from '@/features/units/api';
import type { Unit, UnitStatus, UnitType } from '@/features/units/types';
import { UNIT_TYPE_OPTIONS, UNIT_STATUS_OPTIONS } from '@/features/units/types';
import { confirmDialog } from '@/lib/dialog';

export function UnitDetailPage() {
  const { propertyId, id } = useParams<{ propertyId: string; id: string }>();
  const navigate = useNavigate();
  const { hasRole } = useAuth();

  const [unit, setUnit] = useState<Unit | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchUnit = async () => {
    if (!id) return;
    try {
      setLoading(true);
      const data = await unitsApi.get(id);
      setUnit(data);
      setError(null);
    } catch (err) {
      setError('Failed to load unit');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUnit();
  }, [id]);

  const handleEdit = () => {
    if (propertyId && id) {
      navigate(`/properties/${propertyId}/units/${id}/edit`);
    }
  };

  const handleDelete = async () => {
    if (!propertyId || !id) return;
    const confirmed = await confirmDialog({
      title: 'Delete Unit',
      message: 'Are you sure you want to delete this unit? This action cannot be undone.',
      confirmText: 'Delete',
      variant: 'danger',
    });
    if (!confirmed) return;

    try {
      setDeleting(true);
      navigate(`/properties/${propertyId}/units`);
    } catch (err) {
      console.error(err);
    } finally {
      setDeleting(false);
    }
  };

  const handleBack = () => {
    if (propertyId) {
      navigate(`/properties/${propertyId}/units`);
    }
  };

  if (!unit) {
    if (loading) return <div className="p-8 text-center">Loading...</div>;
    return <div className="p-8 text-center text-red-500">{error || 'Unit not found'}</div>;
  }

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

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="sm" onClick={handleBack} icon={<ArrowLeft className="w-4 h-4" />}>
          Back
        </Button>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{unit.reference}</h1>
          <p className="text-gray-500">{unit.name || 'Unnamed unit'} • {getTypeLabel(unit.unitType)}</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {getStatusBadge(unit.status)}
          <Button variant="outline" onClick={handleEdit} icon={<Edit className="w-4 h-4" />}>
            Edit
          </Button>
          <Button variant="ghost" onClick={handleDelete} icon={<Trash2 className="w-4 h-4" />} disabled={deleting}>
            Delete
          </Button>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
        <Card className="p-6">
          <div className="flex items-center gap-3">
            <Building2 className="w-6 h-6 text-gray-400" />
            <div>
              <p className="text-sm text-gray-500">Building</p>
              <p className="font-semibold">{unit.building?.name || 'No building'}</p>
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <div className="flex items-center gap-3">
            <Bed className="w-6 h-6 text-gray-400" />
            <div>
              <p className="text-sm text-gray-500">Bedrooms</p>
              <p className="text-xl font-semibold">{unit.bedrooms ?? '—'}</p>
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <div className="flex items-center gap-3">
            <Bath className="w-6 h-6 text-gray-400" />
            <div>
              <p className="text-sm text-gray-500">Bathrooms</p>
              <p className="text-xl font-semibold">{unit.bathrooms ?? '—'}</p>
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <div className="flex items-center gap-3">
            <DollarSign className="w-6 h-6 text-gray-400" />
            <div>
              <p className="text-sm text-gray-500">Monthly Rent</p>
              <p className="text-xl font-semibold">KES {Number(unit.monthlyRent).toLocaleString()}</p>
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card className="p-6">
          <h3 className="text-lg font-semibold mb-4">Details</h3>
          <div className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-gray-500">Floor</span>
              <span className="font-medium">{unit.floor ?? '—'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Room Number</span>
              <span className="font-medium">{unit.roomNumber || '—'}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="shrink-0 text-gray-500">Power meter number</span>
              <span className="break-all text-right font-medium">{unit.powerMeterNumber ?? 'Not recorded'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Deposit</span>
              <span className="font-medium">
                {unit.depositAmount ? `KES ${Number(unit.depositAmount).toLocaleString()}` : '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Self-contained</span>
              <span className="font-medium">{unit.selfContained ? 'Yes' : 'No'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Own compound</span>
              <span className="font-medium">{unit.hasOwnCompound ? 'Yes' : 'No'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Parking</span>
              <span className="font-medium">{unit.hasParking ? 'Yes' : 'No'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Gender Neutral</span>
              <span className="font-medium">{unit.genderNeutral ? 'Yes' : 'No'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Students Allowed</span>
              <span className="font-medium">{unit.studentsAllowed ? 'Yes' : 'No'}</span>
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <h3 className="text-lg font-semibold mb-4">Description & Notes</h3>
          <p className="text-gray-600 whitespace-pre-wrap mb-4">{unit.description || 'No description provided'}</p>
          <p className="text-gray-600 whitespace-pre-wrap text-sm">{unit.notes || 'No notes'}</p>
        </Card>
      </div>

      <Card className="p-6">
        <h3 className="text-lg font-semibold mb-4">GPS Coordinates</h3>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <p className="text-sm text-gray-500">Latitude</p>
            <p className="font-mono">{unit.latitude || 'Not set'}</p>
          </div>
          <div>
            <p className="text-sm text-gray-500">Longitude</p>
            <p className="font-mono">{unit.longitude || 'Not set'}</p>
          </div>
        </div>
      </Card>

      <Card className="p-6">
        <h3 className="text-lg font-semibold mb-4">Metadata</h3>
        <div className="grid gap-4 md:grid-cols-4 text-sm">
          <div>
            <p className="text-gray-500">Created</p>
            <p>{formatEat(unit.createdAt)}</p>
          </div>
          <div>
            <p className="text-gray-500">Updated</p>
            <p>{formatEat(unit.updatedAt)}</p>
          </div>
          <div>
            <p className="text-gray-500">Created By</p>
            <p>{unit.createdBy || '—'}</p>
          </div>
          <div>
            <p className="text-gray-500">Updated By</p>
            <p>{unit.updatedBy || '—'}</p>
          </div>
        </div>
      </Card>
      {showWaterMeterLinks && propertyId && hasRole('ADMIN') && <Card className="p-6">
        <Link className="font-semibold underline" to={'/water-meters/' + propertyId + '?unit=' + encodeURIComponent(unit.id)}>Water meters</Link>
      </Card>}
      <UnitLeaseHandover id={unit.id} status={unit.status} />
      <LeaseDirectory embedded resource={`/units/${unit.id}/leases`} />
    </div>
  );
}
