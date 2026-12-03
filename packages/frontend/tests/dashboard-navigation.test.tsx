import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { Header } from '@/components/sidebar/Header';

vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({
    user: { email: 'tenant@example.test', roles: ['TENANT'] },
    hasPermission: (permission: string) => permission === 'maintenance:own',
    hasRole: (role: string) => role === 'TENANT',
    logout: vi.fn(),
    loading: false,
  }),
}));

it('searches only the tenant navigation and opens a matching page from the keyboard', async () => {
  render(
    <MemoryRouter>
      <Header onMenuClick={vi.fn()} />
      <Routes>
        <Route path="/" element={<p>Home screen</p>} />
        <Route path="/my-maintenance" element={<p>Maintenance requests screen</p>} />
      </Routes>
    </MemoryRouter>,
  );

  fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
  const dialog = await screen.findByRole('dialog', { name: 'Search pages' });
  const findPage = within(dialog).getByRole('searchbox', { name: 'Find a page' });
  expect(findPage).toHaveFocus();
  fireEvent.change(findPage, { target: { value: 'settings' } });
  expect(within(dialog).getByText('No matching pages.')).toBeVisible();
  fireEvent.change(findPage, { target: { value: 'maintenance' } });
  expect(within(dialog).getByRole('link', { name: 'My Maintenance' })).toBeVisible();
  fireEvent.submit(findPage.closest('form')!);
  expect(await screen.findByText('Maintenance requests screen')).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
