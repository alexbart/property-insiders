import { useAuth } from '@/features/auth/AuthContext';
import { KenyaShillingIcon } from './KenyaShillingIcon';
import type { LucideIcon } from 'lucide-react';
import {
  LayoutDashboard,
  BookOpen,
  Building2,
  Users,
  User,
  FileText,
  Wrench,
  Eye,
  Home,
  Shield,
  ClipboardList,
  Settings,
} from 'lucide-react';

interface NavigationSection {
  label: string;
  items: NavigationItem[];
}

interface NavigationItem {
  name: string;
  href: string;
  icon: LucideIcon | typeof KenyaShillingIcon;
  permission?: string;
  role?: string;
  roles?: string[];
}

const navigationSections: NavigationSection[] = [
  {
    label: 'Overview',
    items: [
      { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
      { name: 'Help', href: '/help', icon: BookOpen },
    ],
  },
  {
    label: 'Property Management',
    items: [
      { name: 'Approval requests', href: '/approvals', icon: ClipboardList, permission: 'officer-approval:request', role: 'OPERATIONS_OFFICER' },
      { name: 'Assigned properties', href: '/assigned-properties', icon: Building2, permission: 'officer-property:read', role: 'OPERATIONS_OFFICER' },
      { name: 'Property Portfolio', href: '/properties', icon: Building2, permission: 'property:read' },
      { name: 'Landlords', href: '/landlords', icon: Users, permission: 'landlord:read' },
      { name: 'Tenants', href: '/tenants', icon: User, permission: 'tenant:read' },
      { name: 'Leases', href: '/leases', icon: FileText, permission: 'lease:read' },
      { name: 'Finance', href: '/finance', icon: KenyaShillingIcon, permission: 'finance:read' },
      { name: 'Maintenance', href: '/maintenance', icon: Wrench, permission: 'maintenance:read', role: 'ADMIN' },
      { name: 'Operational Dashboard', href: '/operational-dashboard', icon: ClipboardList, permission: 'operations:dashboard', roles: ['ADMIN', 'PROPERTY_MANAGER', 'CARETAKER'] },
      { name: 'Inspections', href: '/inspections', icon: ClipboardList, permission: 'inspection:read', roles: ['ADMIN', 'PROPERTY_MANAGER', 'CARETAKER'] },
      { name: 'Vendors', href: '/vendors', icon: Wrench, permission: 'vendor:admin', role: 'ADMIN' },
      { name: 'Work Orders', href: '/work-orders', icon: Wrench, permission: 'work-order:read', roles: ['ADMIN', 'PROPERTY_MANAGER', 'CARETAKER'] },
      { name: 'Operations Assignments', href: '/operations-assignments', icon: ClipboardList, permission: 'work-assignment:admin', role: 'ADMIN' },
      { name: 'My Move-out Notices', href: '/my-notices', icon: FileText, permission: 'maintenance:own', role: 'TENANT' },
      { name: 'Tenant Notices', href: '/tenant-notices', icon: FileText, permission: 'lease:terminate', role: 'ADMIN' },
      { name: 'My Maintenance', href: '/my-maintenance', icon: Wrench, permission: 'maintenance:own', role: 'TENANT' },
      { name: 'Vacancies & Viewings', href: '/vacancies', icon: Eye, permission: 'vacancy:read' },
      { name: 'Listing Enquiries', href: '/listing-enquiries', icon: ClipboardList, permission: 'system:admin', role: 'ADMIN' },
      { name: 'Listing Enquiries', href: '/listing-enquiries', icon: ClipboardList, permission: 'property:read', role: 'PROPERTY_MANAGER' },
      { name: 'Property Listings', href: '/listings', icon: Home, permission: 'system:admin', role: 'ADMIN' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { name: 'Officer property access', href: '/officer-scope', icon: Shield, permission: 'system:admin', role: 'ADMIN' },
      { name: 'User Management', href: '/users', icon: Users, permission: 'user:list' },
      { name: 'Roles & Permissions', href: '/roles', icon: Shield, permission: 'role:read' },
      { name: 'Review inbox', href: '/approvals', icon: ClipboardList, permission: 'system:admin', role: 'ADMIN' },
      { name: 'Agreement administration', href: '/agreement-administration', icon: FileText, permission: 'system:admin', role: 'ADMIN' },
      { name: 'My agreements', href: '/agreements', icon: FileText, roles: ['TENANT', 'LANDLORD'] },
      { name: 'Audit Logs', href: '/audit-logs', icon: ClipboardList, permission: 'audit:list' },
      { name: 'Settings', href: '/settings', icon: Settings, permission: 'system:admin', role: 'ADMIN' },
    ],
  },
];

export function useNavigationSections(): NavigationSection[] {
  const { hasPermission, hasRole } = useAuth();
  return navigationSections.map((section) => ({
    ...section,
    items: section.items.filter((item) =>
      (!item.permission || hasPermission(item.permission)) &&
      (!item.role || hasRole(item.role)) &&
      !(item.href === '/listing-enquiries' && item.role === 'PROPERTY_MANAGER' && hasRole('ADMIN') && hasPermission('system:admin')) &&
      (!item.roles || item.roles.some(hasRole)),
    ),
  })).filter((section) => section.items.length > 0);
}
