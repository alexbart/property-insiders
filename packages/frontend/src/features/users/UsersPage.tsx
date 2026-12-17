import { useState, useEffect, useCallback } from 'react';
import { apiClient } from '@/lib/api';
import { uatPasswordEnabled } from '@/lib/uat-password';
import { listRoles } from '@/features/roles/api';
import { useAuth } from '@/features/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Modal, ConfirmModal } from '@/components/ui/Modal';
import { SkeletonTable } from '@/components/ui/LoadingStates';
import { Search, Plus, ChevronLeft, ChevronRight, Edit, UserX, Shield, Mail, Phone, CheckCircle, AlertCircle, ArrowUpRight } from 'lucide-react';
import type { CreateUserRequest, User, UserListParams, UserListResponse } from './types';
import { createUser, listUsers, updateUserStatus, assignRoles } from './api';
import { HostedPasswordModal } from './HostedPasswordModal';

export function UsersPage(): JSX.Element {
  const { hasPermission, hasRole } = useAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 0 });
  const [, setFilters] = useState<UserListParams>({ page: 1, limit: 10 });
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'INACTIVE' | 'PENDING' | ''>('');
  const [roleFilter, setRoleFilter] = useState<string>('');
  const [passwordUser, setPasswordUser] = useState<User | null>(null);
  const [hostedAction, setHostedAction] = useState<{ user: User; kind: 'link' | 'password' } | null>(null);
  const [hostedNotice, setHostedNotice] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showRolesModal, setShowRolesModal] = useState(false);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmModal, setConfirmModal] = useState<{ open: boolean; user: User; action: 'activate' | 'deactivate' } | null>(null);
  const [listedUserRoles, setListedUserRoles] = useState<string[]>([]);
  const [availableRoles, setAvailableRoles] = useState<string[]>([]);
  const [roleOptionsError, setRoleOptionsError] = useState('');

  const canCreate = hasPermission('user:create');
  const canUpdate = hasPermission('user:update');
  const canActivate = hasPermission('user:activate');
  const canDeactivate = hasPermission('user:deactivate');
  const canAssignRoles = hasPermission('user:assign_roles');
  const canRead = hasPermission('user:read');
  const hostedUatAdmin = import.meta.env.VITE_HOSTED_UAT === 'true' && hasRole('ADMIN');
  const canLinkIdentity = canActivate && (hostedUatAdmin ||
    (import.meta.env['VITE_VPS_REHEARSAL_UID_LINK'] === 'true' && hasRole('ADMIN')));

  const fetchUsers = useCallback(async () => {
    if (!canRead) return;
    
    try {
      setLoading(true);
      setError(null);
      const params: UserListParams = {
        page: pagination.page,
        limit: pagination.limit,
        ...(searchQuery && { search: searchQuery }),
        ...(statusFilter && { status: statusFilter }),
        ...(roleFilter && { role: roleFilter }),
      };
      
      const response: UserListResponse = await listUsers(params);
      setUsers(response.users);
      setPagination(prev => ({
        ...prev,
        total: response.total,
        totalPages: Math.ceil(response.total / response.limit),
      }));
      
      // Extract unique roles from users for filter dropdown
      const roles = Array.from(new Set(response.users.flatMap(u => u.roles))).sort();
      setListedUserRoles(roles);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch users');
    } finally {
      setLoading(false);
    }
  }, [pagination.page, pagination.limit, searchQuery, statusFilter, roleFilter, canRead]);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  useEffect(() => {
    if (!canCreate && !canAssignRoles) return;
    let active = true;
    void listRoles({ limit: 100 }).then(({ roles }) => {
      if (active) setAvailableRoles(roles.filter((role) => role.isSystem).map((role) => role.name).sort());
    }).catch(() => {
      if (active) setRoleOptionsError('Could not load assignable roles.');
    });
    return () => { active = false; };
  }, [canCreate, canAssignRoles]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setPagination(prev => ({ ...prev, page: 1 }));
    setFilters(prev => ({ ...prev, search: searchQuery, page: 1 }));
  };

  const handleFilterChange = () => {
    setPagination(prev => ({ ...prev, page: 1 }));
    setFilters(prev => ({ ...prev, page: 1 }));
  };

  const handleCreateUser = async (data: CreateUserRequest) => {
    setSaving(true);
    try {
      await createUser(data);
      setShowCreateModal(false);
      if (pagination.page === 1) {
        await fetchUsers();
      } else {
        setPagination((current) => ({ ...current, page: 1 }));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateUser = async () => {
    if (!selectedUser) return;
    
    try {
      setSaving(true);
      await updateUserStatus(selectedUser.id, { status: selectedUser.status });
      setShowEditModal(false);
      fetchUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user');
    } finally {
      setSaving(false);
    }
  };

  const handleAssignRoles = async (roles: string[]) => {
    if (!selectedUser) return;
    
    try {
      setSaving(true);
      await assignRoles(selectedUser.id, { roles });
      setShowRolesModal(false);
      fetchUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to assign roles');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (user: User, action: 'activate' | 'deactivate') => {
    try {
      setSaving(true);
      await updateUserStatus(user.id, { status: action === 'activate' ? 'ACTIVE' : 'INACTIVE' });
      fetchUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${action} user`);
    } finally {
      setSaving(false);
      setConfirmModal(null);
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
    if (!dateString) return 'Never';
    return new Date(dateString).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  if (!canRead) {
    return (
      <div className="text-center py-12">
        <AlertCircle className="w-12 h-12 text-gray-300 mx-auto mb-4" />
        <h3 className="text-lg font-medium text-gray-900">Access Denied</h3>
        <p className="text-gray-500 mt-1">You don't have permission to view users.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Users</h1>
          <p className="text-gray-600 mt-1">Manage user accounts and permissions</p>
        </div>
        {canCreate && (
          <Button onClick={() => setShowCreateModal(true)} size="lg">
            <Plus className="w-4 h-4" />
            Add User
          </Button>
        )}
      </div>

      {!loading && !error && listedUserRoles.length > 0 && (
        <section aria-labelledby="user-role-summary" className="space-y-3">
          <h2 id="user-role-summary" className="text-sm font-semibold text-gray-900">Roles on this page</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {listedUserRoles.map((role) => {
              const members = users.filter((user) => user.roles.includes(role));
              const active = roleFilter === role;
              return (
                <button key={role} type="button" aria-pressed={active}
                  onClick={() => { setRoleFilter(active ? '' : role); handleFilterChange(); }}
                  className="group rounded-xl border border-gray-200 bg-white p-4 text-left shadow-sm transition-shadow hover:shadow-md focus-ring aria-pressed:ring-2 aria-pressed:ring-primary-500">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-semibold capitalize text-gray-900">{role.toLowerCase().replace(/_/g, ' ')}</span>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-gray-400 group-hover:text-primary-700" aria-hidden="true" />
                  </div>
                  <p className="mt-1 text-sm text-gray-600">{members.length} {members.length === 1 ? 'account' : 'accounts'}</p>
                  <div className="mt-3 flex -space-x-1.5" aria-hidden="true">
                    {members.slice(0, 4).map((member) => (
                      <span key={member.id} className="grid h-8 w-8 place-items-center rounded-full border-2 border-white bg-primary-100 text-xs font-semibold text-primary-700">
                        {(member.fullName?.trim() || member.email).slice(0, 2).toUpperCase()}
                      </span>
                    ))}
                    {members.length > 4 && <span className="grid h-8 w-8 place-items-center rounded-full border-2 border-white bg-gray-100 text-xs text-gray-700">+{members.length - 4}</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Filters */}
      <Card className="p-4">
        <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-4">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
            <Input
              type="search"
              placeholder="Search users..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10"
              leftIcon={null}
            />
          </div>
          
          <select
            value={statusFilter}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => { setStatusFilter(e.target.value as 'ACTIVE' | 'INACTIVE' | 'PENDING' | ''); handleFilterChange(); }}
            className="w-full sm:w-40 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-primary-500 text-sm"
          >
            <option value="">All Status</option>
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive</option>
            <option value="PENDING">Pending</option>
          </select>

          <select
            value={roleFilter}
            onChange={(e) => { setRoleFilter(e.target.value); handleFilterChange(); }}
            className="w-full sm:w-48 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-primary-500 text-sm"
          >
            <option value="">All Roles</option>
            {listedUserRoles.map(role => (
              <option key={role} value={role}>{role}</option>
            ))}
          </select>
        </form>
      </Card>

      {/* Users Table */}
      <Card padding="none">
        {loading ? (
          <SkeletonTable rows={5} columns={7} />
        ) : error ? (
          <div className="p-8 text-center">
            <AlertCircle className="w-12 h-12 text-accent-500 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-gray-900">Failed to load users</h3>
            <p className="text-gray-500 mt-1">{error}</p>
            <Button variant="outline" onClick={fetchUsers} className="mt-4">
              Retry
            </Button>
          </div>
        ) : users.length === 0 ? (
          <div className="p-8 text-center">
            <UserX className="w-12 h-12 text-gray-300 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-gray-900">No users found</h3>
            <p className="text-gray-500 mt-1">
              {searchQuery || statusFilter || roleFilter ? 'Try adjusting your filters' : 'Get started by adding a new user'}
            </p>
            {canCreate && (
              <Button onClick={() => setShowCreateModal(true)} className="mt-4">
                <Plus className="w-4 h-4" />
                Add User
              </Button>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">User</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Contact</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Status</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Roles</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Last Login</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Created</th>
                    <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {users.map(user => (
                    <tr key={user.id} className="hover:bg-gray-50">
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="flex items-center">
                          <div className="w-10 h-10 rounded-full bg-primary-100 flex items-center justify-center">
                            <Mail className="w-5 h-5 text-primary-600" />
                          </div>
                          <div className="ml-4">
                            <div className="text-sm font-medium text-gray-900">{user.email}</div>
                            {user.fullName && (
                              <div className="text-sm text-gray-500">{user.fullName}</div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="text-sm text-gray-900">
                          {user.phone ? (
                            <div className="flex items-center gap-1">
                              <Phone className="w-4 h-4 text-gray-400" />
                              {user.phone}
                            </div>
                          ) : (
                            <span className="text-gray-400">—</span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <Badge variant={getStatusVariant(user.status)}>
                          {user.status}
                        </Badge>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="flex flex-wrap gap-1">
                          {user.roles.length > 0 ? (
                            user.roles.map(role => (
                              <Badge key={role} variant="primary" size="sm">
                                {role}
                              </Badge>
                            ))
                          ) : (
                            <span className="text-sm text-gray-400">No roles</span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                        {formatDate(user.lastLoginAt)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                        {formatDate(user.createdAt)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                        <div className="flex items-center justify-end gap-2">
                          {canUpdate && (
                            <button
                              onClick={() => { setSelectedUser(user); setShowEditModal(true); }}
                              className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
                              aria-label="Edit user"
                            >
                              <Edit className="w-4 h-4" />
                            </button>
                          )}
                          {canAssignRoles && (
                            <button
                              onClick={() => { setSelectedUser(user); setShowRolesModal(true); }}
                              className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
                              aria-label="Assign roles"
                            >
                              <Shield className="w-4 h-4" />
                            </button>
                          )}
                          {canLinkIdentity && user.status === 'PENDING' && (
                            <Button type="button" onClick={() => { setHostedNotice(''); setHostedAction({ user, kind: 'link' }); }}>
                              Link and activate
                            </Button>
                          )}
                          {hostedUatAdmin && canUpdate && user.status === 'ACTIVE' && (
                            <Button type="button" onClick={() => { setHostedNotice(''); setHostedAction({ user, kind: 'password' }); }}>
                              Set UAT password
                            </Button>
                          )}
                          {uatPasswordEnabled && hasRole('ADMIN') && canActivate && user.status === 'PENDING' && (
                            <Button type="button" onClick={() => setPasswordUser(user)}>
                              Set UAT password
                            </Button>
                          )}
                          {(canActivate || canDeactivate) && user.status !== 'PENDING' && (
                            <button
                              onClick={() => setConfirmModal({ open: true, user, action: user.status === 'ACTIVE' ? 'deactivate' : 'activate' })}
                              className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
                              aria-label={user.status === 'ACTIVE' ? 'Deactivate user' : 'Activate user'}
                            >
                              {user.status === 'ACTIVE' ? (
                                <UserX className="w-4 h-4" />
                              ) : (
                                <CheckCircle className="w-4 h-4" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {pagination.totalPages > 1 && (
              <div className="px-6 py-4 border-t border-gray-200 flex items-center justify-between">
                <div className="text-sm text-gray-500">
                  Showing {(pagination.page - 1) * pagination.limit + 1} to {Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total} results
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPagination(prev => ({ ...prev, page: prev.page - 1 }))}
                    disabled={pagination.page === 1}
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPagination(prev => ({ ...prev, page: prev.page + 1 }))}
                    disabled={pagination.page === pagination.totalPages}
                  >
                    Next
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </Card>

      {hostedAction?.kind === 'link' && (
        <LinkHostedIdentityModal user={hostedAction.user} onClose={() => setHostedAction(null)}
          onSuccess={() => { setHostedAction(null); setHostedNotice('User activated.'); void fetchUsers(); }} />
      )}
      {hostedAction?.kind === 'password' && (
        <HostedPasswordModal user={hostedAction.user} onClose={() => setHostedAction(null)}
          onSuccess={() => { setHostedAction(null); setHostedNotice('Password changed.'); }} />
      )}
      {hostedNotice && <p role="status" className="mt-4 text-sm text-green-700">{hostedNotice}</p>}

      {passwordUser && (
        <UatPasswordModal
          user={passwordUser}
          onClose={() => setPasswordUser(null)}
          onActivated={() => { setPasswordUser(null); void fetchUsers(); }}
        />
      )}

      {/* Create User Modal */}
      <CreateUserModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onSubmit={handleCreateUser}
        roleOptionsError={roleOptionsError}
        loading={saving}
        availableRoles={availableRoles}
      />

      {/* Edit User Modal */}
      <EditUserModal
        isOpen={showEditModal}
        onClose={() => setShowEditModal(false)}
        user={selectedUser}
        onSubmit={handleUpdateUser}
        loading={saving}
      />

      {/* Assign Roles Modal */}
      <AssignRolesModal
        isOpen={showRolesModal}
        onClose={() => setShowRolesModal(false)}
        user={selectedUser}
        onSubmit={handleAssignRoles}
        loading={saving}
        availableRoles={availableRoles}
      />

      {/* Confirm Status Change Modal */}
      <ConfirmModal
        isOpen={confirmModal?.open ?? false}
        onClose={() => setConfirmModal(null)}
        onConfirm={() => confirmModal && handleStatusChange(confirmModal.user, confirmModal.action)}
        title={confirmModal?.action === 'activate' ? 'Activate User' : 'Deactivate User'}
        message={confirmModal?.action === 'activate' 
          ? `Are you sure you want to activate ${confirmModal?.user?.email}?`
          : `Are you sure you want to deactivate ${confirmModal?.user?.email}? They will no longer be able to access the system.`}
        confirmText={confirmModal?.action === 'activate' ? 'Activate' : 'Deactivate'}
        variant={confirmModal?.action === 'activate' ? 'primary' : 'danger'}
        loading={saving}
      />
    </div>
  );
}

function LinkHostedIdentityModal({ user, onClose, onSuccess }: {
  user: User;
  onClose: () => void;
  onSuccess: () => void;
}): JSX.Element {
  const [authUid, setAuthUid] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (saving) return;
    setError('');
    setSaving(true);
    try {
      await apiClient.post(`/users/${user.id}/hosted-uat-activation`, { authUid: authUid.trim() });
      onSuccess();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not link and activate the account');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal isOpen onClose={() => { if (!saving) onClose(); }} title="Link and activate">
      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <p>Use the confirmed Supabase Auth UID for <strong>{user.email}</strong>.</p>
        <Input label="Supabase User UID" autoComplete="off" required maxLength={36} disabled={saving}
          value={authUid} onChange={(event) => setAuthUid(event.target.value)} />
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={saving} disabled={saving || authUid.trim().length !== 36}>Link and activate</Button>
        </div>
      </form>
    </Modal>
  );
}

function UatPasswordModal({ user, onClose, onActivated }: {
  user: User;
  onClose: () => void;
  onActivated: () => void;
}): JSX.Element {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      await apiClient.post('/users/' + user.id + '/uat-password', { password });
      onActivated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not set the UAT password');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal isOpen onClose={() => { if (!saving) onClose(); }} title="Set UAT password">
      <form onSubmit={submit} className="space-y-4">
        <p>Set a local UAT password for {user.email} and activate their account.</p>
        <Input label="UAT password" type="password" autoComplete="new-password" minLength={8} helperText="Use at least 8 characters." maxLength={128}
          required value={password} onChange={(event) => setPassword(event.target.value)} />
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={saving} disabled={saving || password.length < 8}>Set password and activate</Button>
        </div>
      </form>
    </Modal>
  );
}

// Create User Modal Component
interface CreateUserModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: CreateUserRequest) => Promise<void>;
  loading: boolean;
  availableRoles: string[];
  roleOptionsError: string;
}

function CreateUserModal({ isOpen, onClose, onSubmit, loading, availableRoles, roleOptionsError }: CreateUserModalProps): JSX.Element {
  const [formData, setFormData] = useState<{ email: string; fullName: string; phone: string; roles: string[] }>({ email: '', fullName: '', phone: '', roles: [] });
  const [submitError, setSubmitError] = useState('');
  const [errors, setErrors] = useState<{ email?: string; fullName?: string }>({});

  const validate = () => {
    const newErrors: { email?: string; fullName?: string } = {};
    if (!formData.email.trim()) newErrors.email = 'Email is required';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) newErrors.email = 'Invalid email format';
    if (!formData.fullName.trim()) newErrors.fullName = 'Full name is required';
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setSubmitError('');
    try {
      await onSubmit({
        email: formData.email.trim(),
        fullName: formData.fullName.trim(),
        ...(formData.phone.trim() ? { phone: formData.phone.trim() } : {}),
        roles: formData.roles,
      });
      setFormData({ email: '', fullName: '', phone: '', roles: [] });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to create user');
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add New User" size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        {submitError && <p role="alert" className="text-sm text-red-700">{submitError}</p>}
        <Input
          label="Email"
          type="email"
          value={formData.email}
          onChange={e => setFormData(prev => ({ ...prev, email: e.target.value }))}
          error={errors.email || ''}
          placeholder="user@example.com"
          required
        />
        <Input
          label="Full Name"
          value={formData.fullName}
          onChange={e => setFormData(prev => ({ ...prev, fullName: e.target.value }))}
          error={errors.fullName || ''}
          placeholder="John Doe"
          required
        />
        <Input
          label="Phone"
          type="tel"
          value={formData.phone}
          onChange={e => setFormData(prev => ({ ...prev, phone: e.target.value }))}
          placeholder="+1 (555) 123-4567"
        />
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Roles</label>
          {roleOptionsError && <p role="alert" className="text-sm text-red-700">{roleOptionsError}</p>}
          {!roleOptionsError && !availableRoles.length && <p role="status">Loading assignable roles…</p>}
          <div className="space-y-2">
            {availableRoles.map(role => (
              <label key={role} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={formData.roles.includes(role)}
                  onChange={e => setFormData(prev => ({
                    ...prev,
                    roles: e.target.checked ? [...prev.roles, role] : prev.roles.filter(r => r !== role)
                  }))}
                  className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                />
                <span className="text-sm text-gray-700">{role}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="flex justify-end gap-3 pt-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={loading}>Cancel</Button>
          <Button type="submit" loading={loading} disabled={loading}>Create User</Button>
        </div>
      </form>
    </Modal>
  );
}

// Edit User Modal Component
interface EditUserModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  onSubmit: () => Promise<void>;
  loading: boolean;
}

function EditUserModal({ isOpen, onClose, user, onSubmit, loading }: EditUserModalProps): React.ReactElement | null {
  const [formData, setFormData] = useState<{ fullName: string; phone: string }>({ fullName: '', phone: '' });

  useEffect(() => {
    if (user) {
      setFormData({ fullName: user.fullName || '', phone: user.phone || '' });
    }
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSubmit();
  };

  if (!user) return null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Edit User" size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="text-center mb-4">
          <div className="w-20 h-20 mx-auto rounded-full bg-primary-100 flex items-center justify-center">
            <Mail className="w-10 h-10 text-primary-600" />
          </div>
          <h3 className="mt-2 text-lg font-medium text-gray-900">{user.email}</h3>
          <Badge variant={user.status === 'ACTIVE' ? 'success' : user.status === 'INACTIVE' ? 'danger' : 'warning'} className="mt-1">
            {user.status}
          </Badge>
        </div>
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

// Assign Roles Modal Component
interface AssignRolesModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  onSubmit: (roles: string[]) => Promise<void>;
  loading: boolean;
  availableRoles: string[];
}

function AssignRolesModal({ isOpen, onClose, user, onSubmit, loading, availableRoles }: AssignRolesModalProps): React.ReactElement | null {
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);

  useEffect(() => {
    if (user) {
      setSelectedRoles(user.roles);
    }
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSubmit(selectedRoles);
  };

  if (!user) return null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Assign Roles" size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-sm text-gray-600">Assign roles to <strong>{user.email}</strong></p>
        <div className="space-y-2 max-h-60 overflow-y-auto">
          {availableRoles.map(role => (
            <label key={role} className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
              <input
                type="checkbox"
                checked={selectedRoles.includes(role)}
                onChange={e => setSelectedRoles(prev => 
                  e.target.checked ? [...prev, role] : prev.filter(r => r !== role)
                )}
                className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
              />
              <div>
                <p className="font-medium text-gray-900">{role}</p>
                <p className="text-sm text-gray-500">System role with predefined permissions</p>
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