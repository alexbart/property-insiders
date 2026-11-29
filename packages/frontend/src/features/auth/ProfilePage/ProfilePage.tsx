import { useState } from 'react';
import { useAuth } from '@/features/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card } from '@/components/ui/Card';
import { Alert } from '@/components/ui/Alert';
import { Spinner } from '@/components/ui/Spinner';
import { twMerge } from 'tailwind-merge';
import { User, Mail, Lock, Shield, CheckCircle, AlertCircle } from 'lucide-react';

interface ProfileFormData {
  email: string;
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export function ProfilePage(): JSX.Element {
  const { user, updateProfile } = useAuth();
  const [activeTab, setActiveTab] = useState<'profile' | 'security'>('profile');
  const [formData, setFormData] = useState<ProfileFormData>({
    email: user?.email || '',
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [errors, setErrors] = useState<Partial<ProfileFormData>>({});
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const validateProfile = (): boolean => {
    const newErrors: Partial<ProfileFormData> = {};
    
    if (!formData.email.trim()) {
      newErrors.email = 'Email is required';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      newErrors.email = 'Please enter a valid email address';
    }
    
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const validateSecurity = (): boolean => {
    const newErrors: Partial<ProfileFormData> = {};
    
    if (!formData.currentPassword) {
      newErrors.currentPassword = 'Current password is required';
    }
    
    if (!formData.newPassword) {
      newErrors.newPassword = 'New password is required';
    } else if (formData.newPassword.length < 8) {
      newErrors.newPassword = 'Password must be at least 8 characters';
    } else if (!/[A-Z]/.test(formData.newPassword)) {
      newErrors.newPassword = 'Password must contain at least one uppercase letter';
    } else if (!/[a-z]/.test(formData.newPassword)) {
      newErrors.newPassword = 'Password must contain at least one lowercase letter';
    } else if (!/[0-9]/.test(formData.newPassword)) {
      newErrors.newPassword = 'Password must contain at least one number';
    }
    
    if (formData.newPassword !== formData.confirmPassword) {
      newErrors.confirmPassword = 'Passwords do not match';
    }
    
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuccessMessage(null);
    setErrorMessage(null);

    if (activeTab === 'profile') {
      if (!validateProfile()) return;
      
      setSaving(true);
      try {
        await updateProfile({ email: formData.email });
        setSuccessMessage('Profile updated successfully');
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to update profile');
      } finally {
        setSaving(false);
      }
    } else {
      if (!validateSecurity()) return;
      
      setSaving(true);
      try {
        await updateProfile({ 
          password: formData.newPassword,
          currentPassword: formData.currentPassword 
        });
        setSuccessMessage('Password changed successfully');
        setFormData(prev => ({ ...prev, currentPassword: '', newPassword: '', confirmPassword: '' }));
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to change password');
      } finally {
        setSaving(false);
      }
    }
  };

  const handleChange = (field: keyof ProfileFormData, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors(prev => ({ ...prev, [field]: undefined }));
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-8">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Profile</h1>
          <p className="text-gray-600 mt-1">Manage your account settings and preferences</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="w-16 h-16 rounded-full bg-primary-100 flex items-center justify-center">
            <User className="w-8 h-8 text-primary-600" aria-hidden="true" />
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="border-b border-gray-200">
        <nav className="flex gap-8" aria-label="Profile tabs">
          <button
            type="button"
            className={twMerge(
              'py-4 px-1 border-b-2 font-medium text-sm transition-colors',
              activeTab === 'profile'
                ? 'border-primary-500 text-primary-600'
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
            )}
            onClick={() => setActiveTab('profile')}
            aria-current={activeTab === 'profile' ? 'page' : undefined}
          >
            <span className="flex items-center gap-2">
              <User className="w-4 h-4" aria-hidden="true" />
              Profile
            </span>
          </button>
          <button
            type="button"
            className={twMerge(
              'py-4 px-1 border-b-2 font-medium text-sm transition-colors',
              activeTab === 'security'
                ? 'border-primary-500 text-primary-600'
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
            )}
            onClick={() => setActiveTab('security')}
            aria-current={activeTab === 'security' ? 'page' : undefined}
          >
            <span className="flex items-center gap-2">
              <Lock className="w-4 h-4" aria-hidden="true" />
              Security
            </span>
          </button>
        </nav>
      </div>

      {/* Alerts */}
      {successMessage && (
        <Alert variant="success" className="mb-6" dismissible onDismiss={() => setSuccessMessage(null)}>
          <CheckCircle className="w-5 h-5" aria-hidden="true" />
          {successMessage}
        </Alert>
      )}
      
      {errorMessage && (
        <Alert variant="danger" className="mb-6" dismissible onDismiss={() => setErrorMessage(null)}>
          <AlertCircle className="w-5 h-5" aria-hidden="true" />
          {errorMessage}
        </Alert>
      )}

      {/* Profile Tab */}
      {activeTab === 'profile' && (
        <Card className="p-6">
          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <h2 className="text-lg font-semibold text-gray-900 mb-4">Account Information</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Input
                    id="email"
                    type="email"
                    label="Email Address"
                    value={formData.email}
                    onChange={(e) => handleChange('email', e.target.value)}
                    error={errors.email || ''}
                    leftIcon={<Mail className="w-5 h-5" aria-hidden="true" />}
                    disabled={saving}
                    autoComplete="email"
                  />
                </div>
              </div>
            </div>

            <div className="border-t border-gray-200 pt-6">
              <h2 className="text-lg font-semibold text-gray-900 mb-4">Roles & Permissions</h2>
              <div className="space-y-3">
                {user?.roles.length ? (
                  user.roles.map((role) => (
                    <div
                      key={role}
                      className="flex items-center justify-between p-4 bg-gray-50 rounded-lg"
                    >
                      <div className="flex items-center gap-3">
                        <Shield className="w-5 h-5 text-gray-400" aria-hidden="true" />
                        <div>
                          <p className="font-medium text-gray-900">{role}</p>
                          <p className="text-sm text-gray-500">System role</p>
                        </div>
                      </div>
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-primary-100 text-primary-800">
                        Active
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="text-gray-500 text-center py-8">No roles assigned</p>
                )}
              </div>
            </div>

            <div className="flex justify-end pt-4 border-t border-gray-200">
              <Button type="submit" disabled={saving} size="lg">
                {saving ? (
                  <>
                    <Spinner size="sm" color="white" className="mr-2" />
                    Saving...
                  </>
                ) : (
                  'Save Changes'
                )}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Security Tab */}
      {activeTab === 'security' && (
        <Card className="p-6">
          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <h2 className="text-lg font-semibold text-gray-900 mb-4">Change Password</h2>
              <p className="text-gray-600 mb-6">
                Your password must be at least 8 characters and contain uppercase, lowercase, and numbers.
              </p>
              
              <div className="space-y-4">
                <Input
                  id="currentPassword"
                  type="password"
                  label="Current Password"
                  value={formData.currentPassword}
                  onChange={(e) => handleChange('currentPassword', e.target.value)}
                  error={errors.currentPassword || ''}
                  leftIcon={<Lock className="w-5 h-5" aria-hidden="true" />}
                  disabled={saving}
                  autoComplete="current-password"
                />

                <Input
                  id="newPassword"
                  type="password"
                  label="New Password"
                  value={formData.newPassword}
                  onChange={(e) => handleChange('newPassword', e.target.value)}
                  error={errors.newPassword || ''}
                  leftIcon={<Lock className="w-5 h-5" aria-hidden="true" />}
                  disabled={saving}
                  autoComplete="new-password"
                />

                <Input
                  id="confirmPassword"
                  type="password"
                  label="Confirm New Password"
                  value={formData.confirmPassword}
                  onChange={(e) => handleChange('confirmPassword', e.target.value)}
                  error={errors.confirmPassword || ''}
                  leftIcon={<Lock className="w-5 h-5" aria-hidden="true" />}
                  disabled={saving}
                  autoComplete="new-password"
                />
              </div>
            </div>

            <div className="flex justify-end pt-4 border-t border-gray-200">
              <Button type="submit" disabled={saving} size="lg">
                {saving ? (
                  <>
                    <Spinner size="sm" color="white" className="mr-2" />
                    Updating...
                  </>
                ) : (
                  'Update Password'
                )}
              </Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}