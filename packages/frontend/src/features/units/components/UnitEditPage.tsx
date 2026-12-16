import { isAxiosError } from 'axios';
import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { Select } from '@/components/ui/Select';
import { Checkbox } from '@/components/ui/Checkbox';
import { Card } from '@/components/ui/Card';
import { buildingsApi } from '@/features/buildings/api';
import { unitsApi } from '@/features/units/api';
import type { Unit, UpdateUnitRequest, UnitType, UnitStatus } from '@/features/units/types';
import { UNIT_TYPE_OPTIONS, UNIT_STATUS_OPTIONS } from '@/features/units/types';

export function UnitEditPage() {
  const { propertyId, id } = useParams<{ propertyId: string; id: string }>();
  const navigate = useNavigate();

  const [unit, setUnit] = useState<Unit | null>(null);
  const [formData, setFormData] = useState<UpdateUnitRequest>({
    name: '',
    unitType: 'ONE_BEDROOM',
    buildingId: undefined,
    floor: undefined,
    roomNumber: '',
    bedrooms: undefined,
    bathrooms: undefined,
    selfContained: true,
    hasOwnCompound: false,
    hasParking: false,
    genderNeutral: true,
    studentsAllowed: true,
    description: '',
    monthlyRent: undefined,
    depositAmount: undefined,
    latitude: undefined,
    longitude: undefined,
    notes: '',
  });
  const [status, setStatus] = useState<UnitStatus>('AVAILABLE');
  const [buildings, setBuildings] = useState<Array<{ id: string; name: string; reference: string | null }>>([]);
  const [loadingBuildings, setLoadingBuildings] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<keyof UpdateUnitRequest, string>>({} as Record<keyof UpdateUnitRequest, string>);

  const fetchUnit = async () => {
    if (!id) return;
    try {
      const data = await unitsApi.get(id);
      setUnit(data);
      setFormData({
        name: data.name || '',
        unitType: data.unitType,
        buildingId: data.buildingId || undefined,
        floor: data.floor ?? undefined,
        roomNumber: data.roomNumber || '',
        bedrooms: data.bedrooms ?? undefined,
        bathrooms: data.bathrooms ?? undefined,
        selfContained: data.selfContained,
        hasOwnCompound: data.hasOwnCompound,
        hasParking: data.hasParking,
        genderNeutral: data.genderNeutral,
        studentsAllowed: data.studentsAllowed,
        description: data.description || '',
        monthlyRent: undefined,
        depositAmount: undefined,
        latitude: data.latitude ? parseFloat(data.latitude) : undefined,
        longitude: data.longitude ? parseFloat(data.longitude) : undefined,
        notes: data.notes || '',
      });
      setStatus(data.status);
    } catch (err) {
      console.error(err);
      navigate(`/properties/${propertyId}/units`);
    } finally {
      setLoading(false);
    }
  };

  const loadBuildings = async () => {
    if (!propertyId) return;
    try {
      setLoadingBuildings(true);
      const data = await buildingsApi.list(propertyId, { limit: 100, status: 'ACTIVE' });
      setBuildings(data.buildings);
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingBuildings(false);
    }
  };

  useEffect(() => {
    fetchUnit();
  }, [id, propertyId]);

  useEffect(() => {
    if (propertyId && !unit?.buildingId) {
      loadBuildings();
    }
  }, [propertyId, unit?.buildingId]);

  const validate = () => {
    const newErrors: Record<keyof UpdateUnitRequest, string> = {} as Record<keyof UpdateUnitRequest, string>;
    if (formData.monthlyRent !== undefined && formData.monthlyRent <= 0) {
      newErrors.monthlyRent = 'Monthly rent must be positive';
    }
    if (formData.bedrooms !== undefined && formData.bedrooms < 0) {
      newErrors.bedrooms = 'Bedrooms cannot be negative';
    }
    if (formData.bathrooms !== undefined && formData.bathrooms < 0) {
      newErrors.bathrooms = 'Bathrooms cannot be negative';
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
      await unitsApi.update(id, formData);
      if (status !== unit?.status) {
        await unitsApi.updateStatus(id, { status });
      }
      navigate(`/properties/${propertyId}/units/${id}`);
    } catch (err) {
      if (isAxiosError<{ error?: { message?: string } }>(err) && err.response?.data?.error?.message) {
        alert(err.response.data.error.message);
      } else {
        alert('Failed to update unit');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleChange = <K extends keyof UpdateUnitRequest,>(field: K, value: UpdateUnitRequest[K]) => {
    setFormData((prev: UpdateUnitRequest) => ({ ...prev, [field]: value }));
    if (errors[field]) setErrors((prev: Record<keyof UpdateUnitRequest, string>) => ({ ...prev, [field]: undefined }));
  };

  const handleBooleanChange = (field: keyof UpdateUnitRequest) => {
    setFormData((prev: UpdateUnitRequest) => ({ ...prev, [field]: !prev[field] }));
  };

  if (loading) return <div className="p-8 text-center">Loading...</div>;
  if (!propertyId) return <div>Property ID is required</div>;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="sm" onClick={() => navigate(`/properties/${propertyId}/units/${id}`)} icon={<ArrowLeft className="w-4 h-4" />}>
          Back
        </Button>
        <h1 className="text-2xl font-bold text-gray-900">Edit Unit</h1>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card className="p-6">
          <h2 className="text-lg font-semibold mb-4">Basic Information</h2>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Name</label>
              <Input
                value={formData.name}
                onChange={(e) => handleChange('name', e.target.value)}
                placeholder="Optional unit name"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Building</label>
              <Select
                value={formData.buildingId || ''}
                onChange={(e) => handleChange('buildingId', e.target.value || undefined)}
                options={[{ value: '', label: 'No Building (Standalone)' }, ...buildings.map(b => ({ value: b.id, label: `${b.name} (${b.reference || 'No ref'})` }))]}
                disabled={loadingBuildings}
              />
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Unit Type *</label>
                <Select
                  value={formData.unitType}
                  onChange={(e) => handleChange('unitType', e.target.value as UnitType)}
                  options={UNIT_TYPE_OPTIONS as unknown as Array<{ value: string; label: string }>}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
                <Select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as UnitStatus)}
                  options={UNIT_STATUS_OPTIONS as unknown as Array<{ value: string; label: string }>}
                />
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Floor</label>
                <Input
                  type="number"
                  value={formData.floor ?? ''}
                  onChange={(e) => handleChange('floor', e.target.value ? parseInt(e.target.value) : undefined)}
                  placeholder="Floor number"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Room Number</label>
                <Input
                  value={formData.roomNumber}
                  onChange={(e) => handleChange('roomNumber', e.target.value)}
                  placeholder="e.g., A-101"
                />
              </div>
              <Input
                label="Power meter number"
                value={formData.powerMeterNumber ?? unit?.powerMeterNumber ?? ''}
                onChange={(e) => handleChange('powerMeterNumber', e.target.value)}
                maxLength={80}
                helperText="Optional, for reference only."
              />
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Bedrooms</label>
                <Input
                  type="number"
                  value={formData.bedrooms ?? ''}
                  onChange={(e) => handleChange('bedrooms', e.target.value ? parseInt(e.target.value) : undefined)}
                  placeholder="Number of bedrooms"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Bathrooms</label>
                <Input
                  type="number"
                  value={formData.bathrooms ?? ''}
                  onChange={(e) => handleChange('bathrooms', e.target.value ? parseInt(e.target.value) : undefined)}
                  placeholder="Number of bathrooms"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Monthly Rent</label>
              <Input
                type="number"
                step="0.01"
                value={formData.monthlyRent?.toString() ?? ''}
                onChange={(e) => handleChange('monthlyRent', e.target.value ? parseFloat(e.target.value) : undefined)}
                error={errors.monthlyRent}
                placeholder="e.g., 25000"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Deposit Amount</label>
              <Input
                type="number"
                step="0.01"
                value={formData.depositAmount?.toString() ?? ''}
                onChange={(e) => handleChange('depositAmount', e.target.value ? parseFloat(e.target.value) : undefined)}
                placeholder="e.g., 50000"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
              <Textarea
                value={formData.description}
                onChange={(e) => handleChange('description', e.target.value)}
                placeholder="Unit description"
                rows={3}
              />
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-lg font-semibold mb-4">Features</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="flex items-center gap-2 cursor-pointer">
              <Checkbox
                checked={formData.selfContained}
                onChange={() => handleBooleanChange('selfContained')}
              />
              <span className="text-sm">Self-contained</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <Checkbox
                checked={formData.hasOwnCompound}
                onChange={() => handleBooleanChange('hasOwnCompound')}
              />
              <span className="text-sm">Own compound</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <Checkbox
                checked={formData.hasParking}
                onChange={() => handleBooleanChange('hasParking')}
              />
              <span className="text-sm">Parking</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <Checkbox
                checked={formData.genderNeutral}
                onChange={() => handleBooleanChange('genderNeutral')}
              />
              <span className="text-sm">Gender Neutral</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <Checkbox
                checked={formData.studentsAllowed}
                onChange={() => handleBooleanChange('studentsAllowed')}
              />
              <span className="text-sm">Students Allowed</span>
            </label>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-lg font-semibold mb-4">Location</h2>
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
            onClick={() => navigate(`/properties/${propertyId}/units/${id}`)}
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
