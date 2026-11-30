import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { LandlordGrantsPage } from '@/features/landlords/LandlordGrantsPage';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  permission: vi.fn(),
}));
vi.mock('@/lib/api', () => ({
  apiClient: { get: mocks.get, post: mocks.post },
}));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasPermission: mocks.permission }),
}));

it('reviews a linked account and ownership before offering administrator grant issuance', async () => {
  const property = { id: 'property', name: 'Park House', reference: 'P-1' };
  mocks.permission.mockImplementation(
    (name: string) => name !== 'finance:landlord_grant_authorise_export',
  );
  mocks.get.mockImplementation((path: string) =>
    Promise.resolve({
      data: path.endsWith('/options')
        ? { properties: [property] }
        : path.endsWith('/review')
          ? {
              property,
              episodeKey: 'episode',
              episodeStart: '2026-01-01',
              businessDate: '2026-11-30',
              ownershipEndsOn: null,
              ambiguous: false,
              landlord: {
                name: 'Owner',
                identityRevision: 1,
                user: {
                  id: 'account',
                  email: 'owner@example.test',
                  isActive: true,
                },
              },
            }
          : { rows: [] },
    }),
  );
  render(
    <MemoryRouter initialEntries={['/landlords/owner/financial-grants']}>
      <Routes>
        <Route
          path="/landlords/:id/financial-grants"
          element={<LandlordGrantsPage />}
        />
      </Routes>
    </MemoryRouter>,
  );
  expect(
    screen.queryByRole('button', { name: 'Issue grant' }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Find properties' }));
  await screen.findByRole('option', { name: 'Park House · P-1' });
  fireEvent.change(screen.getByLabelText('Property'), {
    target: { value: 'property' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review ownership' }));
  expect(await screen.findByText('owner@example.test')).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Issue grant' }),
  ).toBeInTheDocument();
  expect(
    screen.queryByLabelText('Authorise exports separately'),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText(/Landlord financial reporting is disabled/),
  ).toBeInTheDocument();
});
