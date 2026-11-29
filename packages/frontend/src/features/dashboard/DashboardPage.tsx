import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Building2, Users, User, FileText, DollarSign, Wrench, Eye, Home, Shield, ClipboardList, Settings, LayoutDashboard } from 'lucide-react';

const comingSoonModules = [
  { name: 'Property Portfolio', href: '/properties', icon: Building2, permission: 'property:read', description: 'Manage your property portfolio and assets' },
  { name: 'Landlords', href: '/landlords', icon: Users, permission: 'landlord:read', description: 'Landlord management and communications' },
  { name: 'Tenants', href: '/tenants', icon: User, permission: 'tenant:read', description: 'Tenant management and lease tracking' },
  { name: 'Leases', href: '/leases', icon: FileText, permission: 'lease:read', description: 'Lease agreements and renewals' },
  { name: 'Finance', href: '/finance', icon: DollarSign, permission: 'finance:read', description: 'Financial reporting and accounting' },
  { name: 'Maintenance', href: '/maintenance', icon: Wrench, permission: 'maintenance:read', description: 'Maintenance requests and work orders' },
  { name: 'Vacancies & Viewings', href: '/vacancies', icon: Eye, permission: 'vacancy:read', description: 'Vacancy management and viewing scheduling' },
  { name: 'Property Listings', href: '/listings', icon: Home, permission: 'listing:read', description: 'Property listings and marketing' },
  { name: 'Audit Logs', href: '/audit-logs', icon: ClipboardList, permission: 'audit:read', description: 'System audit trail and compliance' },
];

export function DashboardPage(): JSX.Element {
  return (
    <div className="space-y-8">
      {/* Welcome Section */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
          <p className="text-gray-600 mt-1">Welcome to Property Insiders — your property management platform.</p>
        </div>
      </div>

      {/* Platform Introduction */}
      <Card className="p-6 border-blue-200 bg-blue-50">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-lg bg-blue-100 flex items-center justify-center flex-shrink-0">
            <LayoutDashboard className="w-6 h-6 text-blue-600" />
          </div>
          <div className="flex-1">
            <h3 className="text-lg font-semibold text-gray-900">Property Insiders Platform</h3>
            <p className="text-gray-600 mt-2">
              A comprehensive property management solution for overseeing portfolios, managing landlords and tenants, 
              tracking leases, handling maintenance, and ensuring compliance through detailed audit logs.
            </p>
            <p className="text-gray-600 mt-2">
              Use the sidebar navigation to access different modules. Your access is determined by your assigned roles and permissions.
            </p>
          </div>
        </div>
      </Card>

      {/* Quick Stats Placeholder */}
      <div className="grid gap-6 md:grid-cols-4">
        <Card className="p-6">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-lg bg-primary-100 flex items-center justify-center">
              <Building2 className="w-6 h-6 text-primary-600" />
            </div>
            <div>
              <p className="text-sm text-gray-500">Properties</p>
              <p className="text-2xl font-bold text-gray-900">—</p>
            </div>
          </div>
        </Card>
        <Card className="p-6">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-lg bg-green-100 flex items-center justify-center">
              <Users className="w-6 h-6 text-green-600" />
            </div>
            <div>
              <p className="text-sm text-gray-500">Active Tenants</p>
              <p className="text-2xl font-bold text-gray-900">—</p>
            </div>
          </div>
        </Card>
        <Card className="p-6">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-lg bg-yellow-100 flex items-center justify-center">
              <FileText className="w-6 h-6 text-yellow-600" />
            </div>
            <div>
              <p className="text-sm text-gray-500">Active Leases</p>
              <p className="text-2xl font-bold text-gray-900">—</p>
            </div>
          </div>
        </Card>
        <Card className="p-6">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-lg bg-purple-100 flex items-center justify-center">
              <Wrench className="w-6 h-6 text-purple-600" />
            </div>
            <div>
              <p className="text-sm text-gray-500">Open Maintenance</p>
              <p className="text-2xl font-bold text-gray-900">—</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Available Modules */}
      <div>
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Available Modules</h2>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {comingSoonModules.map((module) => (
            <Card key={module.name} className="p-5 hover:shadow-md transition-shadow cursor-pointer border-gray-200">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-lg bg-gray-100 flex items-center justify-center flex-shrink-0">
                  <module.icon className="w-5 h-5 text-gray-500" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-medium text-gray-900 truncate">{module.name}</h3>
                    <Badge variant="outline" size="sm">Coming Soon</Badge>
                  </div>
                  <p className="text-sm text-gray-500 mt-1 line-clamp-2">{module.description}</p>
                  <p className="text-xs text-gray-400 mt-2">Requires: <code className="bg-gray-100 px-1.5 py-0.5 rounded">{module.permission}</code></p>
                </div>
              </div>
            </Card>
          ))}
        </div>
      </div>

      {/* Implemented Modules */}
      <div>
        <h2 className="text-lg font-semibold text-gray-900 mb-4 mt-8">Implemented Modules</h2>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <Card className="p-5 border-green-200 bg-green-50">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-green-100 flex items-center justify-center flex-shrink-0">
                <Users className="w-5 h-5 text-green-600" />
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <h3 className="font-medium text-gray-900">User Management</h3>
                  <Badge variant="success" size="sm">Active</Badge>
                </div>
                <p className="text-sm text-gray-500 mt-1">Create, edit, and manage user accounts</p>
                <p className="text-xs text-green-600 mt-2">Requires: user:read</p>
              </div>
            </div>
          </Card>
          <Card className="p-5 border-blue-200 bg-blue-50">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-blue-100 flex items-center justify-center flex-shrink-0">
                <Shield className="w-5 h-5 text-blue-600" />
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <h3 className="font-medium text-gray-900">Roles & Permissions</h3>
                  <Badge variant="primary" size="sm">Active</Badge>
                </div>
                <p className="text-sm text-gray-500 mt-1">Manage roles and assign permissions</p>
                <p className="text-xs text-blue-600 mt-2">Requires: role:read</p>
              </div>
            </div>
          </Card>
          <Card className="p-5 border-purple-200 bg-purple-50">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-purple-100 flex items-center justify-center flex-shrink-0">
                <Settings className="w-5 h-5 text-purple-600" />
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <h3 className="font-medium text-gray-900">Settings</h3>
                  <Badge variant="secondary" size="sm">Active</Badge>
                </div>
                <p className="text-sm text-gray-500 mt-1">System configuration and preferences</p>
                <p className="text-xs text-purple-600 mt-2">Requires: system:admin</p>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}