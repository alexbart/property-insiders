import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { Select } from '@/components/ui/Select';
import { Alert } from '@/components/ui/Alert';
import { Modal } from '@/components/ui/Modal';
import { ArrowLeft, Save, MapPin, Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { createProperty, listLandlordsForSelection, type CreatePropertyRequest, type CreateOwnershipShareRequest, type PropertyClassification, type PropertyType, PROPERTY_CLASSIFICATION_OPTIONS, PROPERTY_TYPE_OPTIONS } from './api';

import { isSupportedPropertyPhoto, propertyPhotoUploadError, supportedTypes, uploadPropertyPhoto } from './PropertyPhotoGallery';

type OwnershipShareForm = {
  landlordId: string;
  percentage: string;
  startDate: string;
  endDate?: string;
  notes?: string;
};

export function PropertyCreatePage(): JSX.Element {
  const navigate = useNavigate();
  const { hasPermission, hasRole } = useAuth();
  const photoPicker = useRef<HTMLInputElement>(null);
  const [photos, setPhotos] = useState<File[]>([]);
  const [photoError, setPhotoError] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formData, setFormData] = useState<CreatePropertyRequest>({
    name: '',
    description: '',
    classification: 'RESIDENTIAL',
    type: 'APARTMENT',
    addressLine1: '',
    addressLine2: '',
    city: '',
    county: '',
    subCounty: '',
    postalCode: '',
    country: 'Kenya',
    postalAddressLine1: '',
    postalAddressLine2: '',
    postalCity: '',
    postalCounty: '',
    postalPostalCode: '',
    postalCountry: 'Kenya',
    notes: '',
    ownershipShares: [],
  });
  const [landlords, setLandlords] = useState<Array<{ id: string; name: string; type: 'INDIVIDUAL' | 'CORPORATE' }>>([]);
  const [showOwnershipModal, setShowOwnershipModal] = useState(false);
  const [editingShareIndex, setEditingShareIndex] = useState<number | null>(null);
  const [shareForm, setShareForm] = useState<{
    landlordId: string;
    percentage: string;
    startDate: string;
    endDate?: string;
    notes?: string;
  }>({
    landlordId: '',
    percentage: '',
    startDate: '',
  });

  const canCreate = hasPermission('property:create');
  const canUploadPhotos = hasRole('ADMIN') && hasPermission('property:read') && hasPermission('property:update');

  useEffect(() => {
    const fetchLandlords = async () => {
      const data = await listLandlordsForSelection();
      setLandlords(data);
    };
    fetchLandlords();
  }, []);

  const handleSave = async () => {
    if (!canCreate || loading || photoError) return;
    try {
      setLoading(true);
      const newProperty = await createProperty(formData);
      const photoFailures: string[] = [];
      for (const file of canUploadPhotos ? photos : []) {
        try {
          await uploadPropertyPhoto(newProperty.id, file);
        } catch (cause) {
          photoFailures.push(file.name + ': ' + propertyPhotoUploadError(cause));
        }
      }
      navigate(`/properties/${newProperty.id}`, {
        state: photoFailures.length ? { photoFailures } : null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create property');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (field: keyof CreatePropertyRequest, value: string | number | boolean | undefined | CreateOwnershipShareRequest[]) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const addOwnershipShare = () => {
    const totalPercentage = formData.ownershipShares?.reduce((sum, s) => sum + s.percentage, 0) || 0;
    const newShare: CreateOwnershipShareRequest = {
      landlordId: shareForm.landlordId,
      percentage: parseFloat(shareForm.percentage),
      startDate: shareForm.startDate,
    };
    if (shareForm.endDate) newShare.endDate = shareForm.endDate;
    if (shareForm.notes) newShare.notes = shareForm.notes;

    if (totalPercentage + newShare.percentage > 100) {
      setError('Total ownership percentage cannot exceed 100%');
      return;
    }

    if (editingShareIndex !== null) {
      const newShares = [...(formData.ownershipShares || [])];
      newShares[editingShareIndex] = newShare;
      handleChange('ownershipShares', newShares);
      setEditingShareIndex(null);
    } else {
      handleChange('ownershipShares', [...(formData.ownershipShares || []), newShare]);
    }

    setShareForm({ landlordId: '', percentage: '', startDate: '' });
    setShowOwnershipModal(false);
    setError(null);
  };

  const editOwnershipShare = (index: number, share: CreateOwnershipShareRequest) => {
    setEditingShareIndex(index);
    const newShareForm: OwnershipShareForm = {
      landlordId: share.landlordId,
      percentage: share.percentage.toString(),
      startDate: share.startDate.split('T')[0] ?? '',
      ...(share.endDate && { endDate: share.endDate.split('T')[0] ?? '' }),
      ...(share.notes && { notes: share.notes }),
    };
    setShareForm(newShareForm);
    setShowOwnershipModal(true);
  };

  const removeOwnershipShare = (index: number) => {
    const newShares = [...(formData.ownershipShares || [])];
    newShares.splice(index, 1);
    handleChange('ownershipShares', newShares);
  };

  const getTypeOptions = (classification: PropertyClassification) => {
    return PROPERTY_TYPE_OPTIONS[classification] || [];
  };

  const selectedTypeOptions = getTypeOptions(formData.classification || 'RESIDENTIAL');
  if (!selectedTypeOptions.find(opt => opt.value === formData.type)) {
    handleChange('type', selectedTypeOptions[0]?.value || 'APARTMENT');
  }

  if (!canCreate) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <div className="mx-auto h-12 w-12 text-gray-300">🔒</div>
          <h3 className="mt-4 text-lg font-medium text-gray-900">Access Denied</h3>
          <p className="mt-1 text-gray-500">You don't have permission to create properties.</p>
        </div>
      </div>
    );
  }

  const totalPercentage = formData.ownershipShares?.reduce((sum, s) => sum + s.percentage, 0) || 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => navigate(-1)}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back
        </Button>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Add Property</h1>
          <p className="text-gray-500">Register a new property with ownership details</p>
        </div>
      </div>

      {error && <Alert variant="danger" className="max-w-2xl"><p>{error}</p></Alert>}

      <Card className="p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Basic Information</h2>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="property-name" className="block text-sm font-medium text-gray-700 mb-1">Name <span className="text-red-500">*</span></label>
              <Input
                id="property-name"
                value={formData.name}
                onChange={(e) => handleChange('name', e.target.value)}
                placeholder="Property name"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Classification <span className="text-red-500">*</span></label>
              <Select
                value={formData.classification}
                onChange={(e) => handleChange('classification', e.target.value as PropertyClassification)}
                placeholder="Select classification"
                options={PROPERTY_CLASSIFICATION_OPTIONS.map(o => ({ value: o.value, label: o.label }))}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Type <span className="text-red-500">*</span></label>
              <Select
                value={formData.type}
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
              value={formData.latitude !== undefined ? formData.latitude.toString() : ''}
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
              value={formData.longitude !== undefined ? formData.longitude.toString() : ''}
              onChange={(e) => handleChange('longitude', e.target.value ? parseFloat(e.target.value) : undefined)}
              placeholder="36.8219"
            />
          </div>
        </div>
        <p className="mt-2 text-sm text-gray-500">Coordinates outside Kenya bounds will be accepted with a warning.</p>
      </Card>

      <Card className="p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Ownership Shares</h2>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="font-medium">Total Allocation: </span>
              <span className={`font-bold ${totalPercentage > 100 ? 'text-red-600' : 'text-green-600'}`}>
                {totalPercentage.toFixed(2)}%
              </span>
            </div>
            <Button variant="outline" onClick={() => { setEditingShareIndex(null); setShareForm({ landlordId: '', percentage: '', startDate: '' }); setShowOwnershipModal(true); }}>
              <Plus className="mr-2 h-4 w-4" />
              Add Owner
            </Button>
          </div>

          {formData.ownershipShares && formData.ownershipShares.length > 0 ? (
            <div className="space-y-2">
              {formData.ownershipShares.map((share: CreateOwnershipShareRequest, index) => {
                const landlord = landlords.find(l => l.id === share.landlordId);
                return (
                  <div key={index} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                    <div className="flex items-center gap-3">
                      <Badge variant={landlord?.type === 'CORPORATE' ? 'default' : 'secondary'}>
                        {landlord?.type}
                      </Badge>
                      <div>
                        <p className="font-medium">{landlord?.name || 'Unknown Landlord'}</p>
                        <p className="text-sm text-gray-500">{share.percentage}% • {share.startDate.split('T')[0]} - {share.endDate ? share.endDate.split('T')[0] : 'Present'}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button variant="ghost" size="sm" onClick={() => editOwnershipShare(index, share)}>
                        Edit
                      </Button>
                      <Button variant="ghost" size="sm" className="text-red-600 hover:text-red-700" onClick={() => removeOwnershipShare(index)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-gray-500 text-center py-8">No ownership shares added yet</p>
          )}
        </div>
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

      <Modal
        isOpen={showOwnershipModal}
        onClose={() => { setShowOwnershipModal(false); setEditingShareIndex(null); setShareForm({ landlordId: '', percentage: '', startDate: '' }); }}
        title={editingShareIndex !== null ? 'Edit Ownership Share' : 'Add Ownership Share'}
        size="md"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Landlord <span className="text-red-500">*</span></label>
            <Select
              value={shareForm.landlordId}
              onChange={(e) => setShareForm(prev => ({ ...prev, landlordId: e.target.value }))}
              placeholder="Select landlord"
              options={landlords.map(l => ({ value: l.id, label: `${l.name} (${l.type})` }))}
              required
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Percentage <span className="text-red-500">*</span></label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                max={100 - totalPercentage}
                value={shareForm.percentage}
                onChange={(e) => setShareForm(prev => ({ ...prev, percentage: e.target.value }))}
                placeholder="100"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Start Date <span className="text-red-500">*</span></label>
              <Input
                type="date"
                value={shareForm.startDate}
                onChange={(e) => setShareForm(prev => ({ ...prev, startDate: e.target.value }))}
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">End Date (Optional)</label>
              <Input
                type="date"
                value={shareForm.endDate}
                onChange={(e) => setShareForm(prev => ({ ...prev, endDate: e.target.value }))}
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Notes</label>
            <Textarea
              value={shareForm.notes}
              onChange={(e) => setShareForm(prev => ({ ...prev, notes: e.target.value }))}
              placeholder="Notes about this ownership share"
              rows={2}
            />
          </div>
          <div className="mt-6 flex justify-end gap-3">
            <Button variant="ghost" onClick={() => { setShowOwnershipModal(false); setEditingShareIndex(null); }}>
              Cancel
            </Button>
            <Button variant="primary" onClick={addOwnershipShare}>
              {editingShareIndex !== null ? 'Update' : 'Add'}
            </Button>
          </div>
        </div>
      </Modal>

      {canUploadPhotos && (
        <Card className="space-y-3 p-6">
          <h2 className="text-lg font-semibold">Property photos</h2>
          <p id="property-create-photo-help" className="text-sm text-gray-600 dark:text-slate-300">
            Optional. Choose up to 20 JPEG, PNG, or WebP photos, up to 3 MB each.
            Photos upload after the property is saved.
          </p>
          <Input
            ref={photoPicker}
            label="Choose property photos"
            type="file"
            accept={supportedTypes.join(',')}
            multiple
            disabled={loading}
            aria-describedby="property-create-photo-help"
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              const invalid = files.length > 20 || files.some((file) => !isSupportedPropertyPhoto(file));
              setPhotos(invalid ? [] : files);
              setPhotoError(invalid ? 'Choose up to 20 JPEG, PNG, or WebP photos no larger than 3 MB each.' : '');
              if (invalid) event.currentTarget.value = '';
            }}
          />
          {photoError && <p role="alert">{photoError}</p>}
          {(photos.length > 0 || photoError) && (
            <Button type="button" variant="outline" disabled={loading} onClick={() => {
              if (photoPicker.current) photoPicker.current.value = '';
              setPhotos([]);
              setPhotoError('');
            }}>
              Clear photo selection
            </Button>
          )}
        </Card>
      )}

      <div className="flex justify-end gap-4">
        <Button variant="ghost" onClick={() => navigate(-1)}>
          Cancel
        </Button>
        <Button onClick={handleSave} disabled={loading || !!photoError || !formData.name.trim() || totalPercentage > 100}>
          <Save className="mr-2 h-4 w-4" />
          {loading ? 'Creating...' : 'Create Property'}
        </Button>
      </div>
    </div>
  );
}
