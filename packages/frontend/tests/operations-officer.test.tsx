import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { RolesPage } from '../src/features/roles/RolesPage';

vi.mock('../src/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasPermission: (permission: string) => permission === 'role:read' }),
}));
vi.mock('../src/features/roles/api', () => ({
  listRoles: async () => ({ roles: [
    { id: 'officer', name: 'OPERATIONS_OFFICER', isSystem: true, permissions: ['auth:login'] },
    { id: 'agent', name: 'AGENT', isSystem: true, permissions: ['auth:login'] },
  ] }),
}));

it('lists the Operations Officer alongside the legacy role', async () => {
  render(<MemoryRouter><RolesPage /></MemoryRouter>);
  expect(await screen.findByText('Operations Officer (Sub-Admin)')).toBeVisible();
  expect(screen.getByText('AGENT')).toBeVisible();
});
