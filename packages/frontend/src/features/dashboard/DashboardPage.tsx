import { handoverUiEnabled } from '@/features/inspections/InspectionHandoversPage';
import { AssignedPropertiesPage } from '@/features/officer-scope/OfficerScopePages';
import { Link } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { PortfolioDashboard } from '@/features/portfolio/PortfolioDashboard';

const links = [
  ['Properties', '/properties', 'property:list'],
  ['Landlords', '/landlords', 'landlord:list'],
  ['Tenants', '/tenants', 'tenant:list'],
  ['Leases', '/leases', 'lease:list'],
  ['Users', '/users', 'user:list'],
  ['Roles', '/roles', 'role:list'],
] as const;

export function DashboardPage(): JSX.Element {
  const { hasPermission, hasRole } = useAuth();
  const approvalShortcut = <Link className="rounded border bg-white px-4 py-2 text-primary-700" to="/approvals">Approvals</Link>;
  if (hasRole('OPERATIONS_OFFICER')) return <>
    {hasPermission('officer-approval:request') && <nav aria-label="Management shortcuts" className="mb-4 flex">{approvalShortcut}</nav>}
    <AssignedPropertiesPage />
  </>;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
        <Link className="rounded-lg border bg-white px-4 py-2 text-sm font-medium text-primary-700 focus-ring" to="/help">Help</Link>
      </div>
      {hasPermission('dashboard:read') ? (
        <PortfolioDashboard />
      ) : (
        <p>No operational dashboard is assigned to your role.</p>
      )}
      <nav aria-label="Management shortcuts" className="flex flex-wrap gap-3">
        {hasRole('ADMIN') && hasPermission('system:admin') && approvalShortcut}
        {handoverUiEnabled && (hasRole('TENANT') || hasRole('FINANCE_OFFICER') ||
          (hasRole('ADMIN') && hasPermission('inspection:review')) ||
          ((hasRole('CARETAKER') || hasRole('PROPERTY_MANAGER')) && hasPermission('inspection:execute'))) &&
          <Link className="rounded border bg-white px-4 py-2 text-primary-700" to="/inspection-handovers">Annex 1 handovers</Link>}
        {links
          .filter(([, , permission]) => hasPermission(permission))
          .map(([label, path]) => (
            <Link
              className="rounded border bg-white px-4 py-2 text-primary-700"
              key={path}
              to={path}
            >
              {label}
            </Link>
          ))}
      </nav>
    </div>
  );
}
