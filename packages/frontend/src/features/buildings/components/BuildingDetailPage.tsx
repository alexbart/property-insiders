import { formatEat } from '@/lib/format-eat';
import { PortfolioPanel } from '@/features/portfolio/PortfolioPanel';
import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Edit, Trash2, Home, MapPin, Building2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { buildingsApi } from '@/features/buildings/api';
import type { Building, BuildingStatus } from '@/features/buildings/types';
import { BUILDING_STATUS_OPTIONS } from '@/features/buildings/types';
import { confirmDialog } from '@/lib/dialog';

export function BuildingDetailPage() {
  const { propertyId, id } = useParams<{ propertyId: string; id: string }>();
  const navigate = useNavigate();

  const [building, setBuilding] = useState<Building | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchBuilding = async () => {
    if (!id) return;
    try {
      setLoading(true);
      const data = await buildingsApi.get(id);
      setBuilding(data);
      setError(null);
    } catch (err) {
      setError('Failed to load building');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBuilding();
  }, [id]);

  const handleEdit = () => {
    if (propertyId && id) {
      navigate(`/properties/${propertyId}/buildings/${id}/edit`);
    }
  };

  const handleDelete = async () => {
    if (!propertyId || !id) return;
    const confirmed = await confirmDialog({
      title: 'Delete Building',
      message: 'Are you sure you want to delete this building? This action cannot be undone.',
      confirmText: 'Delete',
      variant: 'danger',
    });
    if (!confirmed) return;

    try {
      setDeleting(true);
      // Note: Delete endpoint would need to be added to API
      navigate(`/properties/${propertyId}/buildings`);
    } catch (err) {
      console.error(err);
    } finally {
      setDeleting(false);
    }
  };

  const handleBack = () => {
    if (propertyId) {
      navigate(`/properties/${propertyId}/buildings`);
    }
  };

  if (!building) {
    if (loading) return <div className="p-8 text-center">Loading...</div>;
    return <div className="p-8 text-center text-red-500">{error || 'Building not found'}</div>;
  }

  const getStatusBadge = (status: BuildingStatus) => {
    const option = BUILDING_STATUS_OPTIONS.find((opt: { value: BuildingStatus; label: string }) => opt.value === status);
    const variant = status === 'ACTIVE' ? 'success' : status === 'ARCHIVED' ? 'default' : 'warning';
    return <Badge variant={variant}>{option?.label || status}</Badge>;
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="sm" onClick={handleBack} icon={<ArrowLeft className="w-4 h-4" />}>
          Back
        </Button>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{building.name}</h1>
          <p className="text-gray-500">{building.reference || 'No reference'}</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {getStatusBadge(building.status)}
          <Button variant="outline" onClick={handleEdit} icon={<Edit className="w-4 h-4" />}>
            Edit
          </Button>
          <Button variant="ghost" onClick={handleDelete} icon={<Trash2 className="w-4 h-4" />} disabled={deleting}>
            Delete
          </Button>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        <Card className="p-6">
          <div className="flex items-center gap-3">
            <Home className="w-6 h-6 text-gray-400" />
            <div>
              <p className="text-sm text-gray-500">Floors</p>
              <p className="text-xl font-semibold">{building.floors ?? 'Not set'}</p>
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <div className="flex items-center gap-3">
            <MapPin className="w-6 h-6 text-gray-400" />
            <div>
              <p className="text-sm text-gray-500">Address</p>
              <p className="text-xl font-semibold">{building.address || 'Not set'}</p>
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <div className="flex items-center gap-3">
            <Building2 className="w-6 h-6 text-gray-400" />
            <div>
              <p className="text-sm text-gray-500">Units</p>
              <p className="text-xl font-semibold">
                {building.unitCount ?? 0} total / {building.activeUnitCount ?? 0} active
              </p>
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card className="p-6">
          <h3 className="text-lg font-semibold mb-4">Description</h3>
          <p className="text-gray-600 whitespace-pre-wrap">{building.description || 'No description provided'}</p>
        </Card>

        <Card className="p-6">
          <h3 className="text-lg font-semibold mb-4">Notes</h3>
          <p className="text-gray-600 whitespace-pre-wrap">{building.notes || 'No notes'}</p>
        </Card>
      </div>

      <Card className="p-6">
        <h3 className="text-lg font-semibold mb-4">GPS Coordinates</h3>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <p className="text-sm text-gray-500">Latitude</p>
            <p className="font-mono">{building.latitude || 'Not set'}</p>
          </div>
          <div>
            <p className="text-sm text-gray-500">Longitude</p>
            <p className="font-mono">{building.longitude || 'Not set'}</p>
          </div>
        </div>
      </Card>

      <Card className="p-6">
        <h3 className="text-lg font-semibold mb-4">Metadata</h3>
        <div className="grid gap-4 md:grid-cols-4 text-sm">
          <div>
            <p className="text-gray-500">Created</p>
            <p>{formatEat(building.createdAt)}</p>
          </div>
          <div>
            <p className="text-gray-500">Updated</p>
            <p>{formatEat(building.updatedAt)}</p>
          </div>
          <div>
            <p className="text-gray-500">Created By</p>
            <p>{building.createdBy || '—'}</p>
          </div>
          <div>
            <p className="text-gray-500">Updated By</p>
            <p>{building.updatedBy || '—'}</p>
          </div>
        </div>
      </Card>
      <PortfolioPanel kind="occupancy" propertyId={building.propertyId} buildingId={building.id} heading="Building occupancy summary" />
    </div>
  );
}
