import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import {
  LandlordActivityLink,
  LandlordActivityPage,
} from '@/features/finance/LandlordActivityPage';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiClient: { get: mocks.get } }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'owner', roles: ['LANDLORD'] } }),
}));
afterEach(() => vi.resetAllMocks());
const root = '/landlord/finance/properties';

it('keeps the navigation hidden when the server refuses discovery', async () => {
  mocks.get.mockRejectedValue(new Error('Disabled'));
  render(
    <MemoryRouter>
      <LandlordActivityLink />
    </MemoryRouter>,
  );
  await waitFor(() =>
    expect(mocks.get).toHaveBeenCalledWith(root, expect.any(Object)),
  );
  expect(
    screen.queryByRole('link', { name: 'Financial activity' }),
  ).not.toBeInTheDocument();
});

it('shows property-level amounts and no download for a read-only grant', async () => {
  const property = { id: 'property', name: 'Park House', reference: 'P-1' };
  const period = { startDate: '2026-11-01', endDate: '2026-11-28' };
  const cutoff = '2026-11-28T20:59:59.999Z';
  mocks.get.mockImplementation((path: string) =>
    Promise.resolve({
      data:
        path === root
          ? {
              rows: [
                {
                  property,
                  ...period,
                  fields: ['RENT_ALLOCATED'],
                  dashboard: true,
                  statements: true,
                  export: false,
                },
              ],
            }
          : {
              label: 'Entitled-period financial activity',
              property,
              ...period,
              recordedThrough: cutoff,
              attributionRecordedThrough: cutoff,
              amounts: { RENT_ALLOCATED: '125.00' },
              currency: 'KES',
            },
    }),
  );
  render(
    <MemoryRouter>
      <LandlordActivityPage />
    </MemoryRouter>,
  );
  await screen.findByRole('option', { name: /Park House/ });
  fireEvent.change(screen.getByLabelText('Property and permitted period'), {
    target: { value: '0' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Run report' }));
  expect(await screen.findByText('KES 125.00')).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Download CSV' }),
  ).not.toBeInTheDocument();
  expect(mocks.get).toHaveBeenCalledWith(
    root + '/property/statement',
    expect.objectContaining({
      params: expect.objectContaining({ fields: 'RENT_ALLOCATED', ...period }),
    }),
  );
});
