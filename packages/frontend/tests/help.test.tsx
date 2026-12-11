import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { HelpPage } from '@/features/help/HelpPage';
import { Sidebar } from '@/components/sidebar/Sidebar';

const access = vi.hoisted(() => ({ role: 'LANDLORD', permissions: [] as string[] }));

vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({
    hasRole: (role: string) => role === access.role,
    hasPermission: (permission: string) => access.permissions.includes(permission),
    user: null,
  }),
}));

afterEach(cleanup);

it('shows scoped landlord help and omits links to staff workflows', () => {
  access.role = 'LANDLORD';
  access.permissions = ['portfolio:read', 'user:read'];
  render(<MemoryRouter><Sidebar isOpen={false} onClose={vi.fn()} onToggleCollapse={vi.fn()} collapsed={false} /><HelpPage /></MemoryRouter>);
  expect(screen.getByRole('heading', { name: 'Landlord portfolio and reports' })).toBeVisible();
  expect(screen.getByText('See landlord portal screenshots')).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Manage user accounts' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Create and organise properties' })).not.toBeInTheDocument();
  const nav = screen.getByRole('navigation', { name: 'Main navigation' });
  expect(within(nav).getByRole('link', { name: 'Help' })).toHaveAttribute('href', '/help');
  expect(within(nav).queryByRole('link', { name: 'User Management' })).not.toBeInTheDocument();
});

it('links authorised administrators to property creation, reporting and user guidance', () => {
  access.role = 'ADMIN';
  access.permissions = ['property:list', 'property:create', 'portfolio:read', 'finance:statement_read', 'user:list', 'user:read'];
  render(<MemoryRouter><HelpPage /></MemoryRouter>);
  expect(screen.getByRole('heading', { name: 'Create and organise properties' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Open portfolio reports' })).toHaveAttribute('href', '/portfolio/properties');
  expect(screen.getByRole('link', { name: 'Open Financial Statements' })).toHaveAttribute('href', '/finance/statements');
  expect(screen.getByRole('link', { name: 'Open User Management' })).toHaveAttribute('href', '/users');
  expect(screen.queryByRole('heading', { name: 'Landlord portfolio and reports' })).not.toBeInTheDocument();
});

it('opens the current maintenance group and places related links in the requested groups', () => {
  access.role = 'ADMIN';
  access.permissions = [
    'property:read', 'maintenance:read', 'lease:terminate', 'system:admin',
    'operations:dashboard', 'work-assignment:admin',
  ];
  render(<MemoryRouter initialEntries={['/maintenance']}>
    <Sidebar isOpen={false} onClose={vi.fn()} onToggleCollapse={vi.fn()} collapsed={false} />
  </MemoryRouter>);
  const nav = screen.getByRole('navigation', { name: 'Main navigation' });
  const group = (name: string) => nav.querySelector(`summary[aria-label="${name}"]`)!.parentElement!;
  expect(group('Maintenance')).toHaveAttribute('open');
  expect(within(group('Maintenance')).getByRole('link', { name: 'Water meters' })).toHaveAttribute('href', '/water-meters');
  expect(group('Public Website')).not.toHaveAttribute('open');
  expect(within(group('Public Website')).getByText('Listing Enquiries')).toBeInTheDocument();
  expect(within(group('Public Website')).getByText('Property Listings')).toBeInTheDocument();
  expect(within(group('Tenants')).getByText('Tenant Notices')).toBeInTheDocument();
  expect(within(group('Operations')).getByText('Operations Assignments')).toBeInTheDocument();
});
