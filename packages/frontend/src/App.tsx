import { Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from '@/features/auth/AuthContext';
import { ProtectedRoute, PublicOnlyRoute, PermissionRoute } from '@/components/auth/ProtectedRoute';
import { Layout } from '@/components/ui/Layout';
import { HealthPage } from '@/features/health/HealthPage';
import { LoginPage } from '@/features/auth/LoginPage';
import { ForgotPasswordPage } from '@/features/auth/ForgotPasswordPage';
import { ProfilePage } from '@/features/auth/ProfilePage/ProfilePage';
import { UsersPage } from '@/features/users/UsersPage';
import { UserDetailPage } from '@/features/users/UserDetailPage';
import { UserEditPage } from '@/features/users/UserEditPage';
import { RolesPage } from '@/features/roles/RolesPage';
import { RoleDetailPage } from '@/features/roles/RoleDetailPage';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { ForbiddenPage } from '@/pages/ForbiddenPage';
import { NotFoundPage } from '@/components/ui/NotFoundPage';
import { ComingSoonPage } from '@/pages/ComingSoonPage';
import { Building2, Users, User, FileText, DollarSign, Wrench, Eye, Home, ClipboardList, Settings } from 'lucide-react';

export function App(): JSX.Element {
  return (
    <AuthProvider>
      <Layout>
        <Routes>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/health" element={<HealthPage />} />
          <Route path="/api/docs" element={<Navigate to="/api/docs" replace />} />
          
          {/* Public routes */}
          <Route element={<PublicOnlyRoute />}>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/auth/forgot-password" element={<ForgotPasswordPage />} />
          </Route>

          {/* Protected routes - no specific permission required beyond authentication */}
          <Route element={<ProtectedRoute />}>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            
            {/* User Management - requires user:read */}
            <Route element={<PermissionRoute permission="user:read" />}>
              <Route path="/users" element={<UsersPage />} />
              <Route path="/users/:id" element={<UserDetailPage />} />
              <Route path="/users/:id/edit" element={<UserEditPage />} />
            </Route>
            
            {/* Roles & Permissions - requires role:read */}
            <Route element={<PermissionRoute permission="role:read" />}>
              <Route path="/roles" element={<RolesPage />} />
              <Route path="/roles/:id" element={<RoleDetailPage />} />
            </Route>
            
            {/* Settings - requires system:admin */}
            <Route element={<PermissionRoute permission="system:admin" />}>
              <Route path="/settings" element={<ComingSoonPage 
                title="Settings" 
                description="System configuration, preferences, and global settings. This module is restricted to system administrators."
                icon={<Settings className="w-8 h-8" />}
                permission="system:admin"
              />} />
            </Route>
          </Route>

          {/* Protected routes for Property Management modules - placeholder pages */}
          <Route element={<ProtectedRoute />}>
            {/* Property Portfolio - requires property:read */}
            <Route element={<PermissionRoute permission="property:read" />}>
              <Route path="/properties" element={<ComingSoonPage 
                title="Property Portfolio" 
                description="Manage your property portfolio and assets. View property details, track valuations, and manage property documents."
                icon={<Building2 className="w-8 h-8" />}
                permission="property:read"
              />} />
            </Route>
            
            {/* Landlords - requires landlord:read */}
            <Route element={<PermissionRoute permission="landlord:read" />}>
              <Route path="/landlords" element={<ComingSoonPage 
                title="Landlords" 
                description="Landlord management and communications. Track landlord details, contracts, and correspondence."
                icon={<Users className="w-8 h-8" />}
                permission="landlord:read"
              />} />
            </Route>
            
            {/* Tenants - requires tenant:read */}
            <Route element={<PermissionRoute permission="tenant:read" />}>
              <Route path="/tenants" element={<ComingSoonPage 
                title="Tenants" 
                description="Tenant management and lease tracking. View tenant profiles, lease information, and communication history."
                icon={<User className="w-8 h-8" />}
                permission="tenant:read"
              />} />
            </Route>
            
            {/* Leases - requires lease:read */}
            <Route element={<PermissionRoute permission="lease:read" />}>
              <Route path="/leases" element={<ComingSoonPage 
                title="Leases" 
                description="Lease agreements and renewals. Manage lease terms, track expirations, and handle renewals."
                icon={<FileText className="w-8 h-8" />}
                permission="lease:read"
              />} />
            </Route>
            
            {/* Finance - requires finance:read */}
            <Route element={<PermissionRoute permission="finance:read" />}>
              <Route path="/finance" element={<ComingSoonPage 
                title="Finance" 
                description="Financial reporting and accounting. Track income, expenses, generate reports, and manage budgets."
                icon={<DollarSign className="w-8 h-8" />}
                permission="finance:read"
              />} />
            </Route>
            
            {/* Maintenance - requires maintenance:read */}
            <Route element={<PermissionRoute permission="maintenance:read" />}>
              <Route path="/maintenance" element={<ComingSoonPage 
                title="Maintenance" 
                description="Maintenance requests and work orders. Submit, track, and manage maintenance tasks across properties."
                icon={<Wrench className="w-8 h-8" />}
                permission="maintenance:read"
              />} />
            </Route>
            
            {/* Vacancies & Viewings - requires vacancy:read */}
            <Route element={<PermissionRoute permission="vacancy:read" />}>
              <Route path="/vacancies" element={<ComingSoonPage 
                title="Vacancies & Viewings" 
                description="Vacancy management and viewing scheduling. Advertise vacancies, schedule viewings, and track applications."
                icon={<Eye className="w-8 h-8" />}
                permission="vacancy:read"
              />} />
            </Route>
            
            {/* Property Listings - requires listing:read */}
            <Route element={<PermissionRoute permission="listing:read" />}>
              <Route path="/listings" element={<ComingSoonPage 
                title="Property Listings" 
                description="Property listings and marketing. Create and manage property listings for rent or sale."
                icon={<Home className="w-8 h-8" />}
                permission="listing:read"
              />} />
            </Route>
            
            {/* Audit Logs - requires audit:read */}
            <Route element={<PermissionRoute permission="audit:read" />}>
              <Route path="/audit-logs" element={<ComingSoonPage 
                title="Audit Logs" 
                description="System audit trail and compliance. View detailed logs of all system activities and changes."
                icon={<ClipboardList className="w-8 h-8" />}
                permission="audit:read"
              />} />
            </Route>
          </Route>

          <Route path="/forbidden" element={<ForbiddenPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Layout>
    </AuthProvider>
  );
}