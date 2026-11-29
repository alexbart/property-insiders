import { isAxiosError } from 'axios';
import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { Select } from '@/components/ui/Select';
import { Card } from '@/components/ui/Card';
import { buildingsApi } from '@/features/buildings/api';
import type { Building, UpdateBuildingRequest, BuildingStatus } from '@/features/buildings/types';
import { BUILDING_STATUS_OPTIONS } from '@/features/buildings/types';

export function BuildingEditPage() {
  const { propertyId, id } = useParams<{ propertyId: string; id: string }>();
  const navigate = useNavigate();

  const [building, setBuilding] = useState<Building | null>(null);
  const [formData, setFormData] = useState<UpdateBuildingRequest>({
    name: '',
    reference: '',
    description: '',
    floors: undefined,
    address: '',
    latitude: undefined,
    longitude: undefined,
    notes: '',
  });
  const [status, setStatus] = useState<BuildingStatus>('ACTIVE');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<keyof UpdateBuildingRequest, string>>({} as Record<keyof UpdateBuildingRequest, string>);

  const fetchBuilding = async () => {
    if (!id) return;
    try {
      const data = await buildingsApi.get(id);
      setBuilding(data);
      setFormData({
        name: data.name,
        reference: data.reference || '',
        description: data.description || '',
        floors: data.floors ?? undefined,
        address: data.address || '',
        latitude: data.latitude ? parseFloat(data.latitude) : undefined,
        longitude: data.longitude ? parseFloat(data.longitude) : undefined,
        notes: data.notes || '',
      });
      setStatus(data.status);
    } catch (err) {
      console.error(err);
      navigate(`/properties/${propertyId}/buildings`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBuilding();
  }, [id, propertyId]);

  const validate = () => {
    const newErrors: Record<keyof UpdateBuildingRequest, string> = {} as Record<keyof UpdateBuildingRequest, string>;
    if (!formData.name?.trim()) newErrors.name = 'Name is required';
    if (formData.reference && !/^[A-Z0-9\-_]{1,20}$/.test(formData.reference)) {
      newErrors.reference = 'Reference must be uppercase alphanumeric, max 20 chars';
    }
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    if (!validate()) return;

    try {
      setSubmitting(true);
      await buildingsApi.update(id, formData);
      if (status !== building?.status) {
        await buildingsApi.updateStatus(id, { status });
      }
      navigate(`/properties/${propertyId}/buildings/${id}`);
    } catch (err) {
      if (isAxiosError<{ error?: { message?: string } }>(err) && err.response?.data?.error?.message) {
        alert(err.response.data.error.message);
      } else {
        alert('Failed to update building');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleChange = <K extends keyof UpdateBuildingRequest,>(field: K, value: UpdateBuildingRequest[K]) => {
    setFormData((prev: UpdateBuildingRequest) => ({ ...prev, [field]: value }));
    if (errors[field]) setErrors((prev: Record<keyof UpdateBuildingRequest, string>) => ({ ...prev, [field]: undefined }));
  };

  if (loading) return <div className="p-8 text-center">Loading...</div>;
  if (!propertyId) return <div>Property ID is required</div>;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="sm" onClick={() => navigate(`/properties/${propertyId}/buildings/${id}`)} icon={<ArrowLeft className="w-4 h-4" />}>
          Back
        </Button>
        <h1 className="text-2xl font-bold text-gray-900">Edit Building</h1>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card className="p-6">
          <h2 className="text-lg font-semibold mb-4">Basic Information</h2>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Name *</label>
              <Input
                value={formData.name}
                onChange={(e) => handleChange('name', e.target.value)}
                error={errors.name}
                placeholder="Building name"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Reference</label>
              <Input
                value={formData.reference ?? ''}
                onChange={(e) => handleChange('reference', e.target.value.toUpperCase())}
                error={errors.reference}
                placeholder="Optional unique reference (e.g., BLK-A)"
              />
              <p className="text-xs text-gray-500 mt-1">Uppercase alphanumeric, max 20 characters</p>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
              <Textarea
                value={formData.description}
                onChange={(e) => handleChange('description', e.target.value)}
                placeholder="Building description"
                rows={3}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Floors</label>
              <Input
                type="number"
                value={formData.floors ?? ''}
                onChange={(e) => handleChange('floors', e.target.value ? parseInt(e.target.value) : undefined)}
                placeholder="Number of floors"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
              <Select
                value={status}
                onChange={(e) => setStatus(e.target.value as BuildingStatus)}
                options={BUILDING_STATUS_OPTIONS as unknown as Array<{ value: string; label: string }>}
              />
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-lg font-semibold mb-4">Address & Location</h2>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Address</label>
              <Textarea
                value={formData.address}
                onChange={(e) => handleChange('address', e.target.value)}
                placeholder="Full address"
                rows={2}
              />
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Latitude</label>
                <Input
                  type="number"
                  step="any"
                  value={formData.latitude ?? ''}
                  onChange={(e) => handleChange('latitude', e.target.value ? parseFloat(e.target.value) : undefined)}
                  placeholder="e.g., -1.2921"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Longitude</label>
                <Input
                  type="number"
                  step="any"
                  value={formData.longitude ?? ''}
                  onChange={(e) => handleChange('longitude', e.target.value ? parseFloat(e.target.value) : undefined)}
                  placeholder="e.g., 36.8219"
                />
              </div>
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-lg font-semibold mb-4">Notes</h2>
          <Textarea
            value={formData.notes}
            onChange={(e) => handleChange('notes', e.target.value)}
            placeholder="Internal notes"
            rows={3}
          />
        </Card>

        <div className="flex justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => navigate(`/properties/${propertyId}/buildings/${id}`)}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? 'Saving...' : 'Save Changes'}
          </Button>
        </div>
      </form>
    </div>
  );
}
