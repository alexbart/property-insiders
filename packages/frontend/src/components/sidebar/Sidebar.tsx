import { LandlordActivityLink } from '@/features/finance/LandlordActivityPage';
import { NavLink, useLocation } from 'react-router-dom';
import { twMerge } from 'tailwind-merge';
import { useAuth } from '@/features/auth/AuthContext';
import {
  LayoutDashboard,
  Building2,
  Users,
  User,
  FileText,
  DollarSign,
  Wrench,
  Eye,
  Home,
  Shield,
  ClipboardList,
  Settings,
  LogOut,
  ChevronLeft,
  ChevronRight,
  User as UserIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { LucideIcon } from 'lucide-react';

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
  onToggleCollapse?: () => void;
  collapsed?: boolean;
}

interface NavigationSection {
  label: string;
  items: NavigationItem[];
}

interface NavigationItem {
  name: string;
  href: string;
  icon: LucideIcon;
  permission?: string;
  role?: string;
  roles?: string[];
}

const navigationSections: NavigationSection[] = [
  {
    label: 'Overview',
    items: [
      { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
    ],
  },
  {
    label: 'Property Management',
    items: [
      { name: 'Property Portfolio', href: '/properties', icon: Building2, permission: 'property:read' },
      { name: 'Landlords', href: '/landlords', icon: Users, permission: 'landlord:read' },
      { name: 'Tenants', href: '/tenants', icon: User, permission: 'tenant:read' },
      { name: 'Leases', href: '/leases', icon: FileText, permission: 'lease:read' },
      { name: 'Finance', href: '/finance', icon: DollarSign, permission: 'finance:read' },
      { name: 'Maintenance', href: '/maintenance', icon: Wrench, permission: 'maintenance:read', role: 'ADMIN' },
      { name: 'Operational Dashboard', href: '/operational-dashboard', icon: ClipboardList, permission: 'operations:dashboard', roles: ['ADMIN', 'PROPERTY_MANAGER', 'CARETAKER'] },
      { name: 'Inspections', href: '/inspections', icon: ClipboardList, permission: 'inspection:read', roles: ['ADMIN', 'PROPERTY_MANAGER', 'CARETAKER'] },
      { name: 'Vendors', href: '/vendors', icon: Wrench, permission: 'vendor:admin', role: 'ADMIN' },
      { name: 'Work Orders', href: '/work-orders', icon: Wrench, permission: 'work-order:read', roles: ['ADMIN', 'PROPERTY_MANAGER', 'CARETAKER'] },
      { name: 'Operations Assignments', href: '/operations-assignments', icon: ClipboardList, permission: 'work-assignment:admin', role: 'ADMIN' },
      { name: 'My Maintenance', href: '/my-maintenance', icon: Wrench, permission: 'maintenance:own', role: 'TENANT' },
      { name: 'Vacancies & Viewings', href: '/vacancies', icon: Eye, permission: 'vacancy:read' },
      { name: 'Property Listings', href: '/listings', icon: Home, permission: 'listing:read' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { name: 'User Management', href: '/users', icon: Users, permission: 'user:read' },
      { name: 'Roles & Permissions', href: '/roles', icon: Shield, permission: 'role:read' },
      { name: 'Audit Logs', href: '/audit-logs', icon: ClipboardList, permission: 'audit:read' },
      { name: 'Settings', href: '/settings', icon: Settings, permission: 'system:admin' },
    ],
  },
];

export function Sidebar({ isOpen, onClose, onToggleCollapse, collapsed = false }: SidebarProps): JSX.Element {
  const location = useLocation();
  const { user, hasPermission, hasRole, logout, loading } = useAuth();

  const filteredSections = navigationSections.map(section => ({
    ...section,
    items: section.items.filter(item => (!item.permission || hasPermission(item.permission)) && (!item.role || hasRole(item.role)) && (!item.roles || item.roles.some(hasRole))),
  })).filter(section => section.items.length > 0);

  return (
    <>
      {/* Mobile overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-gray-900/50 lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={twMerge(
          'fixed lg:sticky top-16 z-50 h-[calc(100vh-4rem)] bg-white border-r border-gray-200 transition-all duration-300 ease-in-out',
          collapsed ? 'w-20' : 'w-64',
          isOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0',
          'flex flex-col'
        )}
        aria-label="Main navigation"
      >
        {/* Collapse toggle (desktop only) */}
        <div className="hidden lg:flex items-center justify-center h-12 border-b border-gray-200">
          <Button
            variant="ghost"
            size="sm"
            className="w-8 h-8 p-0"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </Button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 py-4 overflow-y-auto" aria-label="Main">
          <LandlordActivityLink />
          {filteredSections.map((section) => (
            <div key={section.label} className="px-3">
              {!collapsed && (
                <h3 className="px-3 py-2 text-xs font-semibold text-gray-400 uppercase tracking-wider">
                  {section.label}
                </h3>
              )}
              <ul className="space-y-1" role="list">
                {section.items.map((item) => {
                  const isActive = location.pathname === item.href || 
                    (item.href !== '/' && location.pathname.startsWith(item.href));
                  
                  return (
                    <li key={item.name}>
                      <NavLink
                        to={item.href}
                        onClick={onClose}
                        className={({ isActive: active }) => twMerge(
                          'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                          'focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2',
                          collapsed
                            ? 'justify-center'
                            : 'justify-start',
                          active
                            ? 'bg-primary-50 text-primary-700'
                            : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                        )}
                        aria-current={isActive ? 'page' : undefined}
                        title={collapsed ? item.name : undefined}
                      >
                        <item.icon className={twMerge('w-5 h-5 flex-shrink-0', isActive ? 'text-primary-600' : 'text-gray-400')} aria-hidden="true" />
                        {!collapsed && <span>{item.name}</span>}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* User section & logout */}
        <div className="border-t border-gray-200 p-4">
          {!collapsed && user && (
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-primary-100 flex items-center justify-center flex-shrink-0">
                <UserIcon className="w-5 h-5 text-primary-600" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-900 truncate">{user.email}</p>
                <p className="text-xs text-gray-500 truncate">
                  {user.roles.length > 0 ? user.roles.join(', ') : 'No roles'}
                </p>
              </div>
            </div>
          )}

          <Button
            variant={collapsed ? 'ghost' : 'outline'}
            className="w-full"
            size="sm"
            onClick={async () => { await logout(); onClose(); }}
            disabled={loading}
            aria-label={collapsed ? 'Logout' : undefined}
          >
            <LogOut className="w-4 h-4 mr-2" aria-hidden="true" />
            {!collapsed && <span>Logout</span>}
          </Button>
        </div>
      </aside>
    </>
  );
}