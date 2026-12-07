import { useState, useEffect, useCallback, type FormEvent } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Input } from '@/components/ui/Input';
import { uatPasswordEnabled } from '@/lib/uat-password';
import { useAuth } from '@/features/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Modal, ConfirmModal } from '@/components/ui/Modal';
import { Alert } from '@/components/ui/Alert';
import { Spinner } from '@/components/ui/Spinner';
import { Edit, Shield, Mail, Phone, AlertCircle, ArrowLeft, Calendar, User as UserIcon } from 'lucide-react';
import type { User, Role } from './types';
import { getUser, updateUserStatus, assignRoles, listRoles, updateUser, changeHostedPassword } from './api';

export function UserDetailPage(): JSX.Element {
  const { hasPermission, hasRole } = useAuth();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [availableRoles, setAvailableRoles] = useState<Role[]>([]);
  const [showRolesModal, setShowRolesModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [passwordChanged, setPasswordChanged] = useState(false);
  const [confirmModal, setConfirmModal] = useState<{ open: boolean; action: 'activate' | 'deactivate' } | null>(null);
  const [saving, setSaving] = useState(false);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);

  const canUpdate = hasPermission('user:update');
  const canActivate = hasPermission('user:activate');
  const canDeactivate = hasPermission('user:deactivate');
  const canAssignRoles = hasPermission('user:assign_roles');

  const fetchUser = useCallback(async () => {
    if (!id) return;
    try {
      setLoading(true);
      setError(null);
      const [userData, rolesData] = await Promise.all([
        getUser(id),
        listRoles(),
      ]);
      setUser(userData);
      setAvailableRoles(rolesData.roles);
      setSelectedRoles(userData.roles);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch user');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchUser();
  }, [fetchUser]);

  const handleStatusChange = async (action: 'activate' | 'deactivate') => {
    if (!user) return;
    try {
      setSaving(true);
      const updatedUser = await updateUserStatus(user.id, { status: action === 'activate' ? 'ACTIVE' : 'INACTIVE' });
      setUser(updatedUser);
      setConfirmModal(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${action} user`);
    } finally {
      setSaving(false);
    }
  };

  const handleAssignRoles = async (roles: string[]) => {
    if (!user) return;
    try {
      setSaving(true);
      await assignRoles(user.id, { roles });
      const updatedUser = await getUser(user.id);
      setUser(updatedUser);
      setSelectedRoles(roles);
      setShowRolesModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to assign roles');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateUser = async (data: { fullName?: string; phone?: string }) => {
    if (!user) return;
    try {
      setSaving(true);
      const updatedUser = await updateUser(user.id, data);
      setUser(updatedUser);
      setShowEditModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user');
    } finally {
      setSaving(false);
    }
  };

  const getStatusVariant = (status: string) => {
    switch (status) {
      case 'ACTIVE': return 'success';
      case 'INACTIVE': return 'danger';
      case 'PENDING': return 'warning';
      default: return 'default';
    }
  };

  const formatDate = (dateString: string | null) => {
    if (!dateString) return '—';
    return new Date(dateString).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center py-12">
        <AlertCircle className="w-12 h-12 text-accent-500 mx-auto mb-4" />
        <h3 className="text-lg font-medium text-gray-900">Failed to load user</h3>
        <p className="text-gray-500 mt-1">{error}</p>
        <Button variant="outline" onClick={fetchUser} className="mt-4">Retry</Button>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="text-center py-12">
        <AlertCircle className="w-12 h-12 text-gray-300 mx-auto mb-4" />
        <h3 className="text-lg font-medium text-gray-900">User not found</h3>
        <Button variant="primary" onClick={() => navigate('/users')} className="mt-4">
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Users
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="sm" onClick={() => navigate('/users')}>
            <ArrowLeft className="w-4 h-4 mr-1" />
            Back
          </Button>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{user.email}</h1>
            <p className="text-gray-600 mt-1">{user.fullName || 'No name provided'}</p>
          </div>
        </div>
        <div className="flex gap-2">
          {canUpdate && (
            <Button onClick={() => { setShowEditModal(true); }}>
              <Edit className="w-4 h-4 mr-2" />
              Edit Profile
            </Button>
          )}
          {canAssignRoles && (
            <Button variant="outline" onClick={() => { setShowRolesModal(true); }}>
              <Shield className="w-4 h-4 mr-2" />
              Manage Roles
            </Button>
          )}
        </div>
      </div>

      {error && (
        <Alert variant="danger" className="mb-6" dismissible onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      {passwordChanged && <Alert variant="success" className="mb-6" dismissible onDismiss={() => setPasswordChanged(false)}>Password changed.</Alert>}

      {/* User Info Cards */}
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        {/* Account Status */}
        <Card>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold text-gray-900">Account Status</h3>
            <Badge variant={getStatusVariant(user.status)} size="lg">
              {user.status}
            </Badge>
          </div>
          <div className="space-y-3 text-sm text-gray-600">
            <div className="flex justify-between">
              <span>Status</span>
              <span className="font-medium">{user.status}</span>
            </div>
            <div className="flex justify-between">
              <span>Email Verified</span>
              <span className="font-medium">{user.email ? 'Yes' : 'No'}</span>
            </div>
          </div>
          {!uatPasswordEnabled && hasRole('ADMIN') && canUpdate && user.status === 'ACTIVE' && (
            <Button variant="outline" size="sm" className="mt-4 w-full"
              onClick={() => { setPasswordChanged(false); setShowPasswordModal(true); }}>
              Change password
            </Button>
          )}
          {(canActivate || canDeactivate) && user.status !== 'PENDING' && (
            <div className="mt-4 pt-4 border-t border-gray-200">
              <Button
                variant={user.status === 'ACTIVE' ? 'danger' : 'primary'}
                size="sm"
                className="w-full"
                onClick={() => setConfirmModal({ open: true, action: user.status === 'ACTIVE' ? 'deactivate' : 'activate' })}
              >
                {user.status === 'ACTIVE' ? 'Deactivate' : 'Activate'} Account
              </Button>
              <p className="text-xs text-gray-500 text-center mt-2">
                {user.status === 'ACTIVE' 
                  ? 'User will lose access to the platform immediately.' 
                  : 'User will regain access to the platform.'}
              </p>
            </div>
          )}
        </Card>

        {/* Roles */}
        <Card>
          <h3 className="text-lg font-semibold text-gray-900 mb-4">Assigned Roles</h3>
          {user.roles.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {user.roles.map(role => (
                <Badge key={role} variant="primary" size="md">
                  {role}
                </Badge>
              ))}
            </div>
          ) : (
            <p className="text-gray-500">No roles assigned</p>
          )}
        </Card>

        {/* Contact Info */}
        <Card>
          <h3 className="text-lg font-semibold text-gray-900 mb-4">Contact Information</h3>
          <div className="space-y-3 text-sm">
            <div className="flex items-center gap-3">
              <Mail className="w-5 h-5 text-gray-400 flex-shrink-0" />
              <div>
                <p className="text-gray-500">Email</p>
                <p className="font-medium text-gray-900">{user.email}</p>
              </div>
            </div>
            {user.phone && (
              <div className="flex items-center gap-3">
                <Phone className="w-5 h-5 text-gray-400 flex-shrink-0" />
                <div>
                  <p className="text-gray-500">Phone</p>
                  <p className="font-medium text-gray-900">{user.phone}</p>
                </div>
              </div>
            )}
            {user.fullName && (
              <div className="flex items-center gap-3">
                <UserIcon className="w-5 h-5 text-gray-400 flex-shrink-0" />
                <div>
                  <p className="text-gray-500">Full Name</p>
                  <p className="font-medium text-gray-900">{user.fullName}</p>
                </div>
              </div>
            )}
          </div>
        </Card>

        {/* Timestamps */}
        <Card>
          <h3 className="text-lg font-semibold text-gray-900 mb-4">Account Timeline</h3>
          <div className="space-y-3 text-sm">
            <div className="flex items-center gap-3">
              <Calendar className="w-5 h-5 text-gray-400 flex-shrink-0" />
              <div>
                <p className="text-gray-500">Created</p>
                <p className="font-medium text-gray-900">{formatDate(user.createdAt)}</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Calendar className="w-5 h-5 text-gray-400 flex-shrink-0" />
              <div>
                <p className="text-gray-500">Last Updated</p>
                <p className="font-medium text-gray-900">{formatDate(user.updatedAt)}</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Calendar className="w-5 h-5 text-gray-400 flex-shrink-0" />
              <div>
                <p className="text-gray-500">Last Login</p>
                <p className="font-medium text-gray-900">{formatDate(user.lastLoginAt)}</p>
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* Edit Profile Modal */}
      <EditProfileModal
        isOpen={showEditModal}
        onClose={() => setShowEditModal(false)}
        user={user}
        onSubmit={handleUpdateUser}
        loading={saving}
      />

      {/* Manage Roles Modal */}
      <ManageRolesModal
        isOpen={showRolesModal}
        onClose={() => setShowRolesModal(false)}
        user={user}
        availableRoles={availableRoles}
        selectedRoles={selectedRoles}
        onSubmit={handleAssignRoles}
        loading={saving}
      />

      {showPasswordModal && (
        <HostedPasswordModal user={user} onClose={() => setShowPasswordModal(false)}
          onSuccess={() => { setShowPasswordModal(false); setPasswordChanged(true); }} />
      )}

      {/* Confirm Status Change Modal */}
      <ConfirmModal
        isOpen={confirmModal?.open ?? false}
        onClose={() => setConfirmModal(null)}
        onConfirm={() => confirmModal && handleStatusChange(confirmModal.action)}
        title={confirmModal?.action === 'activate' ? 'Activate User' : 'Deactivate User'}
        message={confirmModal?.action === 'activate' 
          ? `Are you sure you want to activate ${user.email}?`
          : `Are you sure you want to deactivate ${user.email}? They will no longer be able to access the platform.`}
        confirmText={confirmModal?.action === 'activate' ? 'Activate' : 'Deactivate'}
        variant={confirmModal?.action === 'activate' ? 'primary' : 'danger'}
        loading={saving}
      />
    </div>
  );
}

function HostedPasswordModal({ user, onClose, onSuccess }: {
  user: User;
  onClose: () => void;
  onSuccess: () => void;
}): JSX.Element {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (saving || password.length < 8 || password !== confirmation) return;
    setSaving(true);
    setError(null);
    try {
      await changeHostedPassword(user.id, password);
      onSuccess();
    } catch (cause) {
      setPassword('');
      setConfirmation('');
      setError(cause instanceof Error ? cause.message : 'Could not change the password');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal isOpen onClose={() => { if (!saving) onClose(); }} title="Change password">
      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <p>Set a new sign-in password for <strong>{user.email}</strong>.</p>
        {error && <Alert variant="danger">{error}</Alert>}
        <Input label="New password" type="password" autoComplete="new-password" required
          minLength={8} maxLength={128} disabled={saving} value={password}
          onChange={(event) => setPassword(event.target.value)} />
        <Input label="Confirm new password" type="password" autoComplete="new-password" required
          minLength={8} maxLength={128} disabled={saving} value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)} />
        {confirmation && password !== confirmation && <p role="status">The passwords must match.</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={saving} disabled={saving || password.length < 8 || password !== confirmation}>Save password</Button>
        </div>
      </form>
    </Modal>
  );
}

// Edit Profile Modal
interface EditProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  onSubmit: (data: { fullName?: string; phone?: string }) => Promise<void>;
  loading: boolean;
}

function EditProfileModal({ isOpen, onClose, user, onSubmit, loading }: EditProfileModalProps): JSX.Element | null {
  const [formData, setFormData] = useState({ fullName: '', phone: '' });

  useEffect(() => {
    if (user) {
      setFormData({ fullName: user.fullName || '', phone: user.phone || '' });
    }
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSubmit(formData);
  };

  if (!user) return null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Edit Profile" size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          label="Full Name"
          value={formData.fullName}
          onChange={e => setFormData(prev => ({ ...prev, fullName: e.target.value }))}
        />
        <Input
          label="Phone"
          type="tel"
          value={formData.phone}
          onChange={e => setFormData(prev => ({ ...prev, phone: e.target.value }))}
        />
        <div className="flex justify-end gap-3 pt-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={loading}>Cancel</Button>
          <Button type="submit" loading={loading} disabled={loading}>Save Changes</Button>
        </div>
      </form>
    </Modal>
  );
}

// Manage Roles Modal
interface ManageRolesModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  availableRoles: Role[];
  selectedRoles: string[];
  onSubmit: (roles: string[]) => Promise<void>;
  loading: boolean;
}

function ManageRolesModal({ isOpen, onClose, user, availableRoles, selectedRoles, onSubmit, loading }: ManageRolesModalProps): JSX.Element | null {
  const [localSelectedRoles, setLocalSelectedRoles] = useState<string[]>(selectedRoles);

  useEffect(() => {
    setLocalSelectedRoles(selectedRoles);
  }, [selectedRoles]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSubmit(localSelectedRoles);
  };

  if (!user) return null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Manage Roles" size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-sm text-gray-600">Assign roles to <strong>{user.email}</strong></p>
        <div className="space-y-2 max-h-60 overflow-y-auto">
          {availableRoles.map(role => (
            <label key={role.id} className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
              <input
                type="checkbox"
                checked={localSelectedRoles.includes(role.name)}
                onChange={e => setLocalSelectedRoles(prev => 
                  e.target.checked ? [...prev, role.name] : prev.filter(r => r !== role.name)
                )}
                className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
              />
              <div>
                <p className="font-medium text-gray-900">{role.name}</p>
                {role.description && <p className="text-sm text-gray-500">{role.description}</p>}
                {!role.description && <p className="text-sm text-gray-500">System role with predefined permissions</p>}
                <p className="text-xs text-gray-400">{role.isSystem ? 'System role' : 'Custom role'}</p>
              </div>
            </label>
          ))}
        </div>
        <div className="flex justify-end gap-3 pt-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={loading}>Cancel</Button>
          <Button type="submit" loading={loading} disabled={loading}>Save Roles</Button>
        </div>
      </form>
    </Modal>
  );
}

import { Input } from '@/components/ui/Input';