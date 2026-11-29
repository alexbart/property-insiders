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
  const { hasPermission } = useAuth();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
      {hasPermission('dashboard:read') ? (
        <PortfolioDashboard />
      ) : (
        <p>No operational dashboard is assigned to your role.</p>
      )}
      <nav aria-label="Management shortcuts" className="flex flex-wrap gap-3">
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
