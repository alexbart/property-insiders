import { useState, useEffect, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Alert } from '@/components/ui/Alert';
import { ConfirmModal } from '@/components/ui/Modal';
import { ArrowLeft, Shield, Save, Loader2, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { format } from 'date-fns';
import { getRole, assignPermissions, type Role, type AssignPermissionsRequest } from './api';

const ALL_PERMISSIONS = [
  'user:create', 'user:read', 'user:update', 'user:delete', 'user:list',
  'user:activate', 'user:deactivate', 'user:assign_roles', 'user:revoke_roles',
  'role:create', 'role:read', 'role:update', 'role:delete', 'role:list',
  'role:assign_permissions', 'role:revoke_permissions',
  'auth:login', 'auth:logout', 'auth:me', 'auth:password_recovery',
  'audit:read', 'audit:list',
  'system:admin',
];

const PERMISSION_CATEGORIES = [
  { key: 'user', label: 'User Management', permissions: ALL_PERMISSIONS.filter(p => p.startsWith('user:')) },
  { key: 'role', label: 'Role Management', permissions: ALL_PERMISSIONS.filter(p => p.startsWith('role:')) },
  { key: 'auth', label: 'Authentication', permissions: ALL_PERMISSIONS.filter(p => p.startsWith('auth:')) },
  { key: 'audit', label: 'Audit', permissions: ALL_PERMISSIONS.filter(p => p.startsWith('audit:')) },
  { key: 'system', label: 'System', permissions: ALL_PERMISSIONS.filter(p => p.startsWith('system:')) },
];

function getPermissionCategory(permission: string): string {
  return permission.split(':')[0] ?? 'unknown';
}

export function RoleDetailPage(): JSX.Element {
  const { id } = useParams<{ id: string }>();
  const roleId = id ?? '';
  const { hasPermission } = useAuth();
  const [role, setRole] = useState<Role | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);
  const [expandedCategories, setExpandedCategories] = useState<string[]>(['user', 'role', 'auth', 'audit', 'system']);
  const [showConfirm, setShowConfirm] = useState(false);

  const canRead = hasPermission('role:read');
  const canAssignPermissions = hasPermission('role:assign_permissions');

  const fetchRole = useCallback(async () => {
    if (!roleId || !canRead) return;
    try {
      setLoading(true);
      const data = await getRole(roleId);
      setRole(data);
      setSelectedPermissions(data.permissions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch role');
    } finally {
      setLoading(false);
    }
  }, [roleId, canRead]);

  useEffect(() => {
    fetchRole();
  }, [fetchRole]);

  const handleSave = async () => {
    if (!role || !canAssignPermissions) return;
    try {
      setSaving(true);
      const data: AssignPermissionsRequest = { permissions: selectedPermissions };
      const updatedRole = await assignPermissions(role.id, data);
      setRole(updatedRole);
      setSelectedPermissions(updatedRole.permissions);
      setShowConfirm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update permissions');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmSave = () => {
    setShowConfirm(true);
  };

  const toggleCategory = (categoryKey: string) => {
    setExpandedCategories(prev =>
      prev.includes(categoryKey)
        ? prev.filter(c => c !== categoryKey)
        : [...prev, categoryKey]
    );
  };

  const togglePermission = (permission: string) => {
    setSelectedPermissions(prev =>
      prev.includes(permission)
        ? prev.filter(p => p !== permission)
        : [...prev, permission]
    );
  };

  const hasChanges = role && selectedPermissions.length !== role.permissions.length ||
    role && selectedPermissions.some(p => !role.permissions.includes(p)) ||
    role && role.permissions.some(p => !selectedPermissions.includes(p));

  if (!canRead) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <Shield className="mx-auto h-12 w-12 text-gray-300" />
          <h3 className="mt-4 text-lg font-medium text-gray-900">Access Denied</h3>
          <p className="mt-1 text-gray-500">You don't have permission to view this role.</p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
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

  if (!role) {
    return (
      <Alert variant="danger" className="max-w-2xl">
        <p>Role not found</p>
      </Alert>
    );
  }

  const groupedPermissions = role.permissions.reduce(
    (acc: Record<string, string[]>, perm: string) => {
      const category = getPermissionCategory(perm);
      if (!acc[category]) acc[category] = [];
      acc[category].push(perm);
      return acc;
    },
    {}
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => window.history.back()}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back
        </Button>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{role.name}</h1>
          <p className="text-gray-500">{role.isSystem ? 'System Role' : 'Custom Role'}</p>
        </div>
      </div>

      {role.isSystem && (
        <Alert variant="info">
          This is a system-managed role. Its permissions cannot be modified.
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <Card className="p-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">Description</h2>
            <p className="text-gray-500">{role.description || 'No description provided'}</p>
          </Card>

          <Card className="p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-gray-900">Current Permissions ({role.permissions.length})</h2>
              {!role.isSystem && canAssignPermissions && (
                <Button variant="ghost" size="sm" onClick={() => setSelectedPermissions(ALL_PERMISSIONS)}>
                  Select All
                </Button>
              )}
            </div>
            {Object.entries(groupedPermissions).length === 0 ? (
              <p className="text-gray-500">No permissions assigned</p>
            ) : (
              <div className="space-y-4">
                {Object.entries(groupedPermissions).map(([category, permissions]) => (
                  <div key={category}>
                    <h3 className="text-sm font-medium text-gray-700 mb-2 capitalize">{category} permissions</h3>
                    <div className="flex flex-wrap gap-2">
                      {permissions.map((perm) => (
                        <Badge key={perm} variant="outline" className="text-xs">
                          {perm}
                        </Badge>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {!role.isSystem && canAssignPermissions && (
            <Card className="p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-semibold text-gray-900">Manage Permissions</h2>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setSelectedPermissions([])}>
                    Clear All
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setSelectedPermissions(ALL_PERMISSIONS)}>
                    Select All
                  </Button>
                </div>
              </div>
              <p className="text-sm text-gray-500 mb-4">
                Check/uncheck permissions below. Changes will be saved when you click "Save Changes".
              </p>
              <div className="space-y-4 max-h-96 overflow-y-auto">
                {PERMISSION_CATEGORIES.map(({ key, label, permissions }) => {
                  const categorySelected = permissions.filter(p => selectedPermissions.includes(p)).length;
                  const isExpanded = expandedCategories.includes(key);
                  return (
                    <div key={key} className="border border-gray-200 rounded-lg">
                      <button
                        type="button"
                        onClick={() => toggleCategory(key)}
                        className="w-full px-4 py-3 flex items-center justify-between bg-gray-50 rounded-t-lg hover:bg-gray-100"
                      >
                        <div className="flex items-center gap-3">
                          <span className={isExpanded ? 'text-gray-900' : 'text-gray-500'}>
                            {isExpanded ? <ChevronDown className="h-5 w-5" /> : <ChevronRight className="h-5 w-5" />}
                          </span>
                          <span className="font-medium">{label}</span>
                          <Badge variant="secondary" className="text-xs">
                            {categorySelected}/{permissions.length}
                          </Badge>
                        </div>
                      </button>
                      {isExpanded && (
                        <div className="p-4 border-t border-gray-200 space-y-2">
                          {permissions.map(perm => (
                            <label key={perm} className="flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={selectedPermissions.includes(perm)}
                                onChange={() => togglePermission(perm)}
                                className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                              />
                              <span className="text-sm text-gray-700">{perm}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {hasChanges && (
                <div className="mt-4 flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setSelectedPermissions(role.permissions)}>
                    <RefreshCw className="mr-2 h-4 w-4" />
                    Discard Changes
                  </Button>
                  <Button onClick={handleConfirmSave} disabled={saving}>
                    <Save className="mr-2 h-4 w-4" />
                    {saving ? 'Saving...' : 'Save Changes'}
                  </Button>
                </div>
              )}
            </Card>
          )}

          <Card className="p-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">Metadata</h2>
            <dl className="grid gap-4 sm:grid-cols-2">
              <div>
                <dt className="text-sm text-gray-500">Type</dt>
                <dd className="mt-1 font-medium">
                  <Badge variant={role.isSystem ? 'default' : 'secondary'}>
                    {role.isSystem ? 'System' : 'Custom'}
                  </Badge>
                </dd>
              </div>
              <div>
                <dt className="text-sm text-gray-500">Created</dt>
                <dd className="mt-1 font-medium text-gray-900">{format(new Date(role.createdAt), 'PPp')}</dd>
              </div>
              <div>
                <dt className="text-sm text-gray-500">Last Updated</dt>
                <dd className="mt-1 font-medium text-gray-900">{format(new Date(role.updatedAt), 'PPp')}</dd>
              </div>
            </dl>
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="p-6">
            <div className="flex items-center gap-2 mb-4">
              <Shield className="h-5 w-5 text-gray-400" />
              <h2 className="font-semibold text-gray-900">Information</h2>
            </div>
            <div className="space-y-3 text-sm">
              <p className="text-gray-600">
                <span className="font-medium">Role ID:</span> {role.id}
              </p>
              <p className="text-gray-600">
                <span className="font-medium">Status:</span>{' '}
                <Badge variant={role.isSystem ? 'default' : 'secondary'}>
                  {role.isSystem ? 'System-managed' : 'Custom'}
                </Badge>
              </p>
              <p className="text-gray-600">
                <span className="font-medium">Permissions:</span> {role.permissions.length}
              </p>
            </div>
            {role.isSystem && (
              <div className="mt-4 p-3 bg-gray-50 rounded-lg text-sm text-gray-600">
                System roles are managed by the platform and cannot be modified or deleted.
              </div>
            )}
          </Card>
        </div>
      </div>

      <ConfirmModal
        isOpen={showConfirm}
        onClose={() => setShowConfirm(false)}
        onConfirm={handleSave}
        title="Confirm Permission Changes"
        message={hasChanges
          ? `You are about to update permissions for "${role.name}". This will replace all existing permissions with your selection.`
          : 'No changes detected.'}
        confirmText="Confirm & Save"
        cancelText="Cancel"
        variant="primary"
        loading={saving}
      />
    </div>
  );
}