import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { Select } from '@/components/ui/Select';
import { Alert } from '@/components/ui/Alert';
import { ArrowLeft, Save, MapPin } from 'lucide-react';
import { getProperty, updateProperty, type Property, type UpdatePropertyRequest, type PropertyClassification, type PropertyType, PROPERTY_CLASSIFICATION_OPTIONS, PROPERTY_TYPE_OPTIONS } from './api';

export function PropertyEditPage(): JSX.Element {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const [property, setProperty] = useState<Property | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formData, setFormData] = useState<UpdatePropertyRequest>({});

  const canRead = hasPermission('property:read');
  const canUpdate = hasPermission('property:update');

  useEffect(() => {
    const fetchProperty = async () => {
      if (!id || !canRead) return;
      try {
        setLoading(true);
        const data = await getProperty(id);
        setProperty(data);
        setFormData({
          name: data.name,
          description: data.description || '',
          classification: data.classification,
          type: data.type,
          addressLine1: data.addressLine1 || '',
          addressLine2: data.addressLine2 || '',
          city: data.city || '',
          county: data.county || '',
          subCounty: data.subCounty || '',
          postalCode: data.postalCode || '',
          country: data.country || 'Kenya',
          postalAddressLine1: data.postalAddressLine1 || '',
          postalAddressLine2: data.postalAddressLine2 || '',
          postalCity: data.postalCity || '',
          postalCounty: data.postalCounty || '',
          postalPostalCode: data.postalPostalCode || '',
          postalCountry: data.postalCountry || 'Kenya',
          notes: data.notes || '',
          ...(data.latitude && { latitude: parseFloat(data.latitude) }),
          ...(data.longitude && { longitude: parseFloat(data.longitude) }),
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to fetch property');
      } finally {
        setLoading(false);
      }
    };
    fetchProperty();
  }, [id, canRead]);

  const handleSave = async () => {
    if (!property || !canUpdate) return;
    try {
      setSaving(true);
      await updateProperty(property.id, formData);
      navigate(`/properties/${property.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update property');
    } finally {
      setSaving(false);
    }
  };

  const handleChange = (field: keyof UpdatePropertyRequest, value: string | number | boolean | undefined) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const selectedTypeOptions = PROPERTY_TYPE_OPTIONS[formData.classification || property?.classification || 'RESIDENTIAL'] || [];

  if (!canRead) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <div className="mx-auto h-12 w-12 text-gray-300">🔒</div>
          <h3 className="mt-4 text-lg font-medium text-gray-900">Access Denied</h3>
          <p className="mt-1 text-gray-500">You don't have permission to edit properties.</p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="h-8 w-8 animate-spin text-gray-400 border-4 border-gray-300 border-t-primary-600 rounded-full" />
      </div>
    );
  }

  if (error) {
    return (
      <Alert variant="danger" className="max-w-2xl">
        <p>{error}</p>
      </Alert>
    );
  }

  if (!property) {
    return (
      <Alert variant="danger" className="max-w-2xl">
        <p>Property not found</p>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => navigate(-1)}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back
        </Button>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Edit Property</h1>
          <p className="text-gray-500">Update property information</p>
        </div>
      </div>

      {error && <Alert variant="danger" className="max-w-2xl"><p>{error}</p></Alert>}

      <Card className="p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Basic Information</h2>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Name <span className="text-red-500">*</span></label>
              <Input
                value={formData.name}
                onChange={(e) => handleChange('name', e.target.value)}
                placeholder="Property name"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Classification <span className="text-red-500">*</span></label>
              <Select
                value={formData.classification || property.classification}
                onChange={(e) => handleChange('classification', e.target.value as PropertyClassification)}
                placeholder="Select classification"
                options={PROPERTY_CLASSIFICATION_OPTIONS.map(o => ({ value: o.value, label: o.label }))}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Type <span className="text-red-500">*</span></label>
              <Select
                value={formData.type || property.type}
                onChange={(e) => handleChange('type', e.target.value as PropertyType)}
                placeholder="Select type"
                options={selectedTypeOptions.map(o => ({ value: o.value, label: o.label }))}
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
            <Textarea
              value={formData.description}
              onChange={(e) => handleChange('description', e.target.value)}
              placeholder="Property description"
              rows={3}
            />
          </div>
        </div>
      </Card>

      <Card className="p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
          <MapPin className="h-5 w-5 text-gray-400" />
          Physical Address
        </h2>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Address Line 1</label>
              <Input
                value={formData.addressLine1}
                onChange={(e) => handleChange('addressLine1', e.target.value)}
                placeholder="Street address"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Address Line 2</label>
              <Input
                value={formData.addressLine2}
                onChange={(e) => handleChange('addressLine2', e.target.value)}
                placeholder="Apartment, suite, etc."
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">City</label>
              <Input
                value={formData.city}
                onChange={(e) => handleChange('city', e.target.value)}
                placeholder="Nairobi"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">County</label>
              <Input
                value={formData.county}
                onChange={(e) => handleChange('county', e.target.value)}
                placeholder="Nairobi County"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Sub-County</label>
              <Input
                value={formData.subCounty}
                onChange={(e) => handleChange('subCounty', e.target.value)}
                placeholder="Westlands"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Postal Code</label>
              <Input
                value={formData.postalCode}
                onChange={(e) => handleChange('postalCode', e.target.value)}
                placeholder="00100"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Country</label>
              <Input
                value={formData.country}
                onChange={(e) => handleChange('country', e.target.value)}
                placeholder="Kenya"
              />
            </div>
          </div>
        </div>
      </Card>

      <Card className="p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Postal Address (if different)</h2>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Postal Address Line 1</label>
              <Input
                value={formData.postalAddressLine1}
                onChange={(e) => handleChange('postalAddressLine1', e.target.value)}
                placeholder="PO Box or street address"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Postal Address Line 2</label>
              <Input
                value={formData.postalAddressLine2}
                onChange={(e) => handleChange('postalAddressLine2', e.target.value)}
                placeholder="Additional details"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Postal City</label>
              <Input
                value={formData.postalCity}
                onChange={(e) => handleChange('postalCity', e.target.value)}
                placeholder="Nairobi"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Postal County</label>
              <Input
                value={formData.postalCounty}
                onChange={(e) => handleChange('postalCounty', e.target.value)}
                placeholder="Nairobi County"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Postal Code</label>
              <Input
                value={formData.postalPostalCode}
                onChange={(e) => handleChange('postalPostalCode', e.target.value)}
                placeholder="00100"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Postal Country</label>
              <Input
                value={formData.postalCountry}
                onChange={(e) => handleChange('postalCountry', e.target.value)}
                placeholder="Kenya"
              />
            </div>
          </div>
        </div>
      </Card>

      <Card className="p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
          <MapPin className="h-5 w-5 text-gray-400" />
          GPS Coordinates
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Latitude</label>
            <Input
              type="number"
              step="0.000001"
              min="-90"
              max="90"
              value={formData.latitude ?? ''}
              onChange={(e) => handleChange('latitude', e.target.value ? parseFloat(e.target.value) : undefined)}
              placeholder="-1.2921"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Longitude</label>
            <Input
              type="number"
              step="0.000001"
              min="-180"
              max="180"
              value={formData.longitude ?? ''}
              onChange={(e) => handleChange('longitude', e.target.value ? parseFloat(e.target.value) : undefined)}
              placeholder="36.8219"
            />
          </div>
        </div>
        <p className="mt-2 text-sm text-gray-500">Coordinates outside Kenya bounds will be accepted with a warning.</p>
      </Card>

      <Card className="p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Notes</h2>
        <Textarea
          value={formData.notes}
          onChange={(e) => handleChange('notes', e.target.value)}
          placeholder="Additional notes about the property"
          rows={3}
        />
      </Card>

      <div className="flex justify-end gap-4">
        <Button variant="ghost" onClick={() => navigate(-1)}>
          Cancel
        </Button>
        <Button onClick={handleSave} disabled={saving || !formData.name?.trim()}>
          <Save className="mr-2 h-4 w-4" />
          {saving ? 'Saving...' : 'Save Changes'}
        </Button>
      </div>
    </div>
  );
}
