import { isAxiosError } from 'axios';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { Select } from '@/components/ui/Select';
import { Card } from '@/components/ui/Card';
import { tenantsApi } from '@/features/tenants/api';
import type {
  CreateTenantRequest,
  IdentificationType,
} from '@/features/tenants/types';
import { IDENTIFICATION_TYPE_OPTIONS } from '@/features/tenants/types';

export function TenantCreatePage() {
  const navigate = useNavigate();

  const [formData, setFormData] = useState<CreateTenantRequest>({
    firstName: '',
    middleName: null,
    lastName: '',
    email: null,
    phoneNumber: '',
    alternativePhone: null,
    identificationType: null,
    identificationNumber: null,
    identificationCountry: null,
    dateOfBirth: null,
    occupation: null,
    employer: null,
    postalAddress: null,
    physicalAddress: null,
    emergencyContactName: null,
    emergencyContactPhone: null,
    emergencyContactRelationship: null,
    nextOfKinName: null,
    nextOfKinPhone: null,
    nextOfKinRelationship: null,
    notes: null,
  });
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<
    Record<keyof CreateTenantRequest, string>
  >({} as Record<keyof CreateTenantRequest, string>);

  const validate = () => {
    const newErrors: Record<keyof CreateTenantRequest, string> = {} as Record<
      keyof CreateTenantRequest,
      string
    >;
    if (!formData.firstName.trim())
      newErrors.firstName = 'First name is required';
    if (!formData.lastName.trim()) newErrors.lastName = 'Last name is required';
    if (!formData.phoneNumber.trim())
      newErrors.phoneNumber = 'Phone number is required';
    if (formData.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      newErrors.email = 'Invalid email format';
    }
    if (formData.identificationNumber && !formData.identificationType) {
      newErrors.identificationType =
        'Identification type is required when number is provided';
    }
    if (formData.dateOfBirth) {
      const dob = new Date(formData.dateOfBirth);
      if (dob > new Date())
        newErrors.dateOfBirth = 'Date of birth cannot be in the future';
    }
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    try {
      setSubmitting(true);
      await tenantsApi.create({
        ...formData,
        identificationCountry: formData.identificationNumber?.trim()
          ? formData.identificationCountry || 'KE'
          : null,
        email: formData.email || null,
        alternativePhone: formData.alternativePhone || null,
        emergencyContactPhone: formData.emergencyContactPhone || null,
        nextOfKinPhone: formData.nextOfKinPhone || null,
        dateOfBirth: formData.dateOfBirth
          ? new Date(formData.dateOfBirth).toISOString()
          : null,
      });
      navigate('/tenants');
    } catch (err) {
      if (
        isAxiosError<{ error?: { message?: string } }>(err) &&
        err.response?.data?.error?.message
      ) {
        alert(err.response.data.error.message);
      } else {
        alert('Failed to create tenant');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleChange = <K extends keyof CreateTenantRequest>(
    field: K,
    value: CreateTenantRequest[K]
  ) => {
    // Convert empty strings to null for optional fields
    const processedValue = value === '' ? null : value;
    setFormData((prev: CreateTenantRequest) => ({
      ...prev,
      [field]: processedValue,
    }));
    if (errors[field])
      setErrors((prev: Record<keyof CreateTenantRequest, string>) => ({
        ...prev,
        [field]: undefined,
      }));
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center gap-4">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => navigate('/tenants')}
          icon={<ArrowLeft className="w-4 h-4" />}
        >
          Back
        </Button>
        <h1 className="text-2xl font-bold text-gray-900">Create Tenant</h1>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card className="p-6">
          <h2 className="text-lg font-semibold mb-4">Personal Details</h2>
          <div className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  First Name *
                </label>
                <Input
                  value={formData.firstName}
                  onChange={(e) => handleChange('firstName', e.target.value)}
                  error={errors.firstName}
                  placeholder="First name"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Middle Name
                </label>
                <Input
                  value={formData.middleName ?? ''}
                  onChange={(e) => handleChange('middleName', e.target.value)}
                  placeholder="Middle name"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Last Name *
                </label>
                <Input
                  value={formData.lastName}
                  onChange={(e) => handleChange('lastName', e.target.value)}
                  error={errors.lastName}
                  placeholder="Last name"
                />
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Email
                </label>
                <Input
                  type="email"
                  value={formData.email ?? ''}
                  onChange={(e) => handleChange('email', e.target.value)}
                  error={errors.email}
                  placeholder="tenant@example.com"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Date of Birth
                </label>
                <Input
                  type="date"
                  value={formData.dateOfBirth ?? ''}
                  onChange={(e) => handleChange('dateOfBirth', e.target.value)}
                  error={errors.dateOfBirth}
                />
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Occupation
                </label>
                <Input
                  value={formData.occupation ?? ''}
                  onChange={(e) => handleChange('occupation', e.target.value)}
                  placeholder="Occupation"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Employer
                </label>
                <Input
                  value={formData.employer ?? ''}
                  onChange={(e) => handleChange('employer', e.target.value)}
                  placeholder="Employer"
                />
              </div>
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-lg font-semibold mb-4">Identification</h2>
          <div className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  ID Type
                </label>
                <Select
                  value={formData.identificationType ?? ''}
                  onChange={(e) =>
                    handleChange(
                      'identificationType',
                      (e.target.value || null) as IdentificationType | null
                    )
                  }
                  options={[
                    { value: '', label: 'Select ID type' },
                    ...IDENTIFICATION_TYPE_OPTIONS,
                  ]}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  ID Number
                </label>
                <Input
                  value={formData.identificationNumber ?? ''}
                  onChange={(e) =>
                    handleChange('identificationNumber', e.target.value || null)
                  }
                  placeholder="Identification number"
                />
              </div>
              <Input
                label="Issuing country (two-letter code)"
                maxLength={2}
                value={formData.identificationCountry ?? (formData.identificationNumber?.trim() ? 'KE' : '')}
                onChange={(event) =>
                  handleChange(
                    'identificationCountry',
                    event.target.value.toUpperCase() || null
                  )
                }
              />
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-lg font-semibold mb-4">Contact Information</h2>
          <div className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Phone Number *
                </label>
                <Input
                  value={formData.phoneNumber}
                  onChange={(e) => handleChange('phoneNumber', e.target.value)}
                  error={errors.phoneNumber}
                  placeholder="+254 7XX XXX XXX"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Alternative Phone
                </label>
                <Input
                  value={formData.alternativePhone ?? ''}
                  onChange={(e) =>
                    handleChange('alternativePhone', e.target.value)
                  }
                  placeholder="+254 7XX XXX XXX"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Postal Address
              </label>
              <Textarea
                value={formData.postalAddress ?? ''}
                onChange={(e) => handleChange('postalAddress', e.target.value)}
                placeholder="Postal address"
                rows={2}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Physical Address
              </label>
              <Textarea
                value={formData.physicalAddress ?? ''}
                onChange={(e) =>
                  handleChange('physicalAddress', e.target.value)
                }
                placeholder="Physical address"
                rows={2}
              />
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-lg font-semibold mb-4">Emergency Contact</h2>
          <div className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Name
                </label>
                <Input
                  value={formData.emergencyContactName ?? ''}
                  onChange={(e) =>
                    handleChange('emergencyContactName', e.target.value)
                  }
                  placeholder="Emergency contact name"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Phone
                </label>
                <Input
                  value={formData.emergencyContactPhone ?? ''}
                  onChange={(e) =>
                    handleChange('emergencyContactPhone', e.target.value)
                  }
                  placeholder="+254 7XX XXX XXX"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Relationship
                </label>
                <Input
                  value={formData.emergencyContactRelationship ?? ''}
                  onChange={(e) =>
                    handleChange('emergencyContactRelationship', e.target.value)
                  }
                  placeholder="e.g., Spouse, Parent, Sibling"
                />
              </div>
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-lg font-semibold mb-4">Next of Kin</h2>
          <div className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Name
                </label>
                <Input
                  value={formData.nextOfKinName ?? ''}
                  onChange={(e) =>
                    handleChange('nextOfKinName', e.target.value)
                  }
                  placeholder="Next of kin name"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Phone
                </label>
                <Input
                  value={formData.nextOfKinPhone ?? ''}
                  onChange={(e) =>
                    handleChange('nextOfKinPhone', e.target.value)
                  }
                  placeholder="+254 7XX XXX XXX"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Relationship
                </label>
                <Input
                  value={formData.nextOfKinRelationship ?? ''}
                  onChange={(e) =>
                    handleChange('nextOfKinRelationship', e.target.value)
                  }
                  placeholder="e.g., Spouse, Parent, Sibling"
                />
              </div>
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-lg font-semibold mb-4">Notes</h2>
          <Textarea
            value={formData.notes ?? ''}
            onChange={(e) => handleChange('notes', e.target.value)}
            placeholder="Internal notes"
            rows={3}
          />
        </Card>

        <div className="flex justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => navigate('/tenants')}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? 'Creating...' : 'Create Tenant'}
          </Button>
        </div>
      </form>
    </div>
  );
}
