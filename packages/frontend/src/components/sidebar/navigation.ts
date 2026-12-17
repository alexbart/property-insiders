import { useAuth } from '@/features/auth/AuthContext';
import { KenyaShillingIcon } from './KenyaShillingIcon';
import { myFollowUpsPath, rentCollectionsEnabled, rentCollectionsPath } from '@/features/finance/rent-collections-config';
import { showWaterMeterLinks, showWaterReviewLinks } from '@/features/water-meters/WaterMetersPage';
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
  Droplets,
  Globe,
} from 'lucide-react';

interface NavigationSection {
  label: string;
  icon?: LucideIcon;
  items: NavigationItem[];
}

interface NavigationItem {
  name: string;
  href: string;
  icon: LucideIcon | typeof KenyaShillingIcon;
  permission?: string;
  role?: string;
  roles?: string[];
  waterMeterUat?: boolean;
  waterReviewUat?: boolean;
  rentCollections?: boolean;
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
    icon: Building2,
    items: [
      { name: 'Property Portfolio', href: '/properties', icon: Building2, permission: 'property:read' },
      { name: 'Landlords', href: '/landlords', icon: Users, permission: 'landlord:read' },
      { name: 'Vacancies & Viewings', href: '/vacancies', icon: Eye, permission: 'vacancy:read' },
      { name: 'Finance', href: '/finance', icon: KenyaShillingIcon, permission: 'finance:read' },
      { name: 'Rent Collections', href: rentCollectionsPath, icon: KenyaShillingIcon, permission: 'rent-collections:read', roles: ['ADMIN', 'FINANCE_OFFICER'], rentCollections: true },
    ],
  },
  {
    label: 'Tenants',
    icon: Users,
    items: [
      { name: 'Tenants', href: '/tenants', icon: User, permission: 'tenant:read' },
      { name: 'Leases', href: '/leases', icon: FileText, permission: 'lease:read' },
      { name: 'Tenant Notices', href: '/tenant-notices', icon: FileText, permission: 'lease:terminate', role: 'ADMIN' },
      { name: 'My Move-out Notices', href: '/my-notices', icon: FileText, permission: 'maintenance:own', role: 'TENANT' },
    ],
  },
  {
    label: 'Maintenance',
    icon: Wrench,
    items: [
      { name: 'Maintenance triage', href: '/maintenance', icon: Wrench, permission: 'maintenance:read', role: 'ADMIN' },
      { name: 'Water meters', href: '/water-meters', icon: Droplets, permission: 'property:read', role: 'ADMIN', waterMeterUat: true },
      { name: 'Water meters', href: '/water-meters', icon: Droplets, permission: 'work-order:read', roles: ['CARETAKER', 'PROPERTY_MANAGER'], waterReviewUat: true },
      { name: 'Property maintenance', href: '/property-maintenance', icon: Wrench, roles: ['LANDLORD', 'CARETAKER', 'PROPERTY_MANAGER', 'OPERATIONS_OFFICER', 'FINANCE_OFFICER', 'AGENT'] },
      { name: 'My Maintenance', href: '/my-maintenance', icon: Wrench, permission: 'maintenance:own', role: 'TENANT' },
      { name: 'Inspections', href: '/inspections', icon: ClipboardList, permission: 'inspection:read', roles: ['ADMIN', 'PROPERTY_MANAGER', 'CARETAKER'] },
      { name: 'Work Orders', href: '/work-orders', icon: Wrench, permission: 'work-order:read', roles: ['ADMIN', 'PROPERTY_MANAGER', 'CARETAKER'] },
      { name: 'Vendors', href: '/vendors', icon: Wrench, permission: 'vendor:admin', role: 'ADMIN' },
    ],
  },
  {
    label: 'Operations',
    icon: ClipboardList,
    items: [
      { name: 'Operational Dashboard', href: '/operational-dashboard', icon: ClipboardList, permission: 'operations:dashboard', roles: ['ADMIN', 'PROPERTY_MANAGER', 'CARETAKER'] },
      { name: 'Operations Assignments', href: '/operations-assignments', icon: ClipboardList, permission: 'work-assignment:admin', role: 'ADMIN' },
      { name: 'Approval requests', href: '/approvals', icon: ClipboardList, permission: 'officer-approval:request', role: 'OPERATIONS_OFFICER' },
      { name: 'Assigned properties', href: '/assigned-properties', icon: Building2, permission: 'officer-property:read', role: 'OPERATIONS_OFFICER' },
      { name: 'My Rent Follow-ups', href: myFollowUpsPath, icon: ClipboardList, permission: 'rent-follow-up:own', rentCollections: true },
    ],
  },
  {
    label: 'Public Website',
    icon: Globe,
    items: [
      { name: 'Listing Enquiries', href: '/listing-enquiries', icon: ClipboardList, permission: 'system:admin', role: 'ADMIN' },
      { name: 'Listing Enquiries', href: '/listing-enquiries', icon: ClipboardList, permission: 'property:read', role: 'PROPERTY_MANAGER' },
      { name: 'Property Listings', href: '/listings', icon: Home, permission: 'system:admin', role: 'ADMIN' },
    ],
  },
  {
    label: 'Administration',
    icon: Settings,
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
      (!item.waterMeterUat || showWaterMeterLinks) &&
      (!item.rentCollections || rentCollectionsEnabled) &&
      (!item.waterReviewUat || (showWaterReviewLinks && !(hasRole('ADMIN') && hasPermission('property:read')))) &&
      (!item.permission || hasPermission(item.permission)) &&
      (!item.role || hasRole(item.role)) &&
      !(item.href === '/listing-enquiries' && item.role === 'PROPERTY_MANAGER' && hasRole('ADMIN') && hasPermission('system:admin')) &&
      (!item.roles || item.roles.some(hasRole)),
    ),
  })).filter((section) => section.items.length > 0);
}
