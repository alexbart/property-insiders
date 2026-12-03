import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { AppLayout } from '@/components/ui/Layout';

vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({
    user: { email: 'tenant@example.test', roles: ['TENANT'] },
    hasPermission: (permission: string) => permission === 'maintenance:own',
    hasRole: (role: string) => role === 'TENANT',
    logout: vi.fn(),
    loading: false,
    isAuthenticated: true,
  }),
}));

it('searches only the tenant navigation and opens a matching page from the keyboard', async () => {
  render(
    <MemoryRouter>
      <AppLayout>
      <Routes>
        <Route path="/" element={<p>Home screen</p>} />
        <Route path="/my-maintenance" element={<p>Maintenance requests screen</p>} />
      </Routes>
      </AppLayout>
    </MemoryRouter>,
  );

  fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Search pages' }));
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

  const theme = screen.getByRole('button', { name: 'Dark theme' });
  fireEvent.click(theme);
  expect(theme).toHaveAttribute('aria-pressed', 'true');
  expect(document.documentElement.dataset['appTheme']).toBe('dark');
  expect(localStorage.getItem('property-insiders-theme')).toBe('dark');
  expect(screen.getByRole('link', { name: '+254 723 030 033' })).toHaveAttribute('href', 'tel:+254723030033');
  expect(screen.getByRole('link', { name: 'Facebook' })).toHaveAttribute(
    'href', 'https://www.facebook.com/p/Property-Insiders-Commercial-Agency-Ltd-100063897944108/',
  );
  expect(screen.getByText('Building Value, Securing Your Future.')).toBeVisible();
});
