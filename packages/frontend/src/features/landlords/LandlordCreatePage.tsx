import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea'
import { Select } from '@/components/ui/Select';
import { Alert } from '@/components/ui/Alert';
import { ArrowLeft, Save } from 'lucide-react';
import { createLandlord, type CreateLandlordRequest } from './api';

export function LandlordCreatePage(): JSX.Element {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formData, setFormData] = useState<CreateLandlordRequest>({
    type: 'INDIVIDUAL',
    name: '',
    email: '',
    phone: '',
    identification: '',
    registrationNo: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    postalCode: '',
    country: 'Kenya',
    notes: '',
    userId: '',
  });

  const canCreate = hasPermission('landlord:create');

  const handleSave = async () => {
    if (!canCreate) return;
    try {
      setLoading(true);
      const newLandlord = await createLandlord(formData);
      navigate(`/landlords/${newLandlord.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create landlord');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (field: keyof CreateLandlordRequest, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const isCorporate = formData.type === 'CORPORATE';

  if (!canCreate) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <div className="mx-auto h-12 w-12 text-gray-300">🔒</div>
          <h3 className="mt-4 text-lg font-medium text-gray-900">Access Denied</h3>
          <p className="mt-1 text-gray-500">You don't have permission to create landlords.</p>
        </div>
      </div>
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
          <h1 className="text-2xl font-bold text-gray-900">Add Landlord</h1>
          <p className="text-gray-500">Create a new landlord profile</p>
        </div>
      </div>

      {error && <Alert variant="danger" className="max-w-2xl"><p>{error}</p></Alert>}

      <Card className="p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Landlord Type</h2>
        <Select
          value={formData.type}
          onChange={(e) => handleChange('type', e.target.value as 'INDIVIDUAL' | 'CORPORATE')}
          placeholder="Select type"
          options={[
            { value: 'INDIVIDUAL', label: 'Individual' },
            { value: 'CORPORATE', label: 'Corporate' },
          ]}
          className="max-w-md"
        />
        <p className="mt-2 text-sm text-gray-500">
          {isCorporate
            ? 'Corporate landlords require a registration number.'
            : 'Individual landlords require an identification number.'}
        </p>
      </Card>

      <Card className="p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Basic Information</h2>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Name <span className="text-red-500">*</span></label>
              <Input
                value={formData.name}
                onChange={(e) => handleChange('name', e.target.value)}
                placeholder="Landlord name"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Email</label>
              <Input
                type="email"
                value={formData.email}
                onChange={(e) => handleChange('email', e.target.value)}
                placeholder="email@example.com"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Phone</label>
              <Input
                value={formData.phone}
                onChange={(e) => handleChange('phone', e.target.value)}
                placeholder="+254 7XX XXX XXX"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                {isCorporate ? 'Registration Number <span className="text-red-500">*</span>' : 'Identification <span className="text-red-500">*</span>'}
              </label>
              <Input
                value={isCorporate ? formData.registrationNo : formData.identification}
                onChange={(e) => handleChange(isCorporate ? 'registrationNo' : 'identification', e.target.value)}
                placeholder={isCorporate ? 'Company registration number' : 'National ID / Passport'}
                required={true}
              />
            </div>
          </div>
        </div>
      </Card>

      <Card className="p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Address</h2>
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
              <label className="block text-sm font-medium text-gray-700 mb-1">State/County</label>
              <Input
                value={formData.state}
                onChange={(e) => handleChange('state', e.target.value)}
                placeholder="Nairobi County"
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
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Additional Information</h2>
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Notes</label>
            <Textarea
              value={formData.notes}
              onChange={(e) => handleChange('notes', e.target.value)}
              placeholder="Additional notes about the landlord"
              rows={3}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Linked User Account (Optional)</label>
            <Input
              value={formData.userId}
              onChange={(e) => handleChange('userId', e.target.value)}
              placeholder="User UUID (if linking to existing account)"
            />
          </div>
        </div>
      </Card>

      <div className="flex justify-end gap-4">
        <Button variant="ghost" onClick={() => navigate(-1)}>
          Cancel
        </Button>
        <Button onClick={handleSave} disabled={loading || !formData.name.trim() || (isCorporate && !formData.registrationNo?.trim()) || (!isCorporate && !formData.identification?.trim())}>
          <Save className="mr-2 h-4 w-4" />
          {loading ? 'Creating...' : 'Create Landlord'}
        </Button>
      </div>
    </div>
  );
}
