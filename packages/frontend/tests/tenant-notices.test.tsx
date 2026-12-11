import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { TenantNoticesPage } from '@/features/tenants/TenantNoticesPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiClient: api }));

beforeEach(() => {
  vi.resetAllMocks();
  api.get.mockResolvedValue({
    data: {
      notices: [],
      hasMore: false,
      earliestMoveOutOn: '2027-01-10T00:00:00.000Z',
      leases: [{ id: 'synthetic-lease', reference: 'LSE-2026-0003' }],
    },
  });
});

async function fillForm() {
  render(
    <MemoryRouter>
      <TenantNoticesPage />
    </MemoryRouter>,
  );
  const lease = await screen.findByRole('combobox', { name: 'Lease' });
  fireEvent.change(lease, { target: { value: 'synthetic-lease' } });
  const date = screen.getByLabelText<HTMLInputElement>(
    'Requested move-out date',
  );
  // The browser can commit a native date without a React change event.
  date.value = '2027-01-10';
  return date;
}

it('submits the actual native date value even without a React change event', async () => {
  api.post.mockResolvedValue({});
  const date = await fillForm();
  expect(date.min).toBe('2027-01-10');
  fireEvent.click(screen.getByRole('button', { name: 'Submit notice' }));

  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith('/tenant/notices', {
      leaseId: 'synthetic-lease',
      moveOutOn: '2027-01-10',
    }),
  );
  expect(await screen.findByText('Notice saved.')).toBeInTheDocument();
  expect(date.value).toBe('');
});

it('shows the API client error message and preserves the entered date after rejection', async () => {
  api.post.mockRejectedValue(
    new Error('This lease already has an open or accepted notice.'),
  );
  const date = await fillForm();
  fireEvent.click(screen.getByRole('button', { name: 'Submit notice' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This lease already has an open or accepted notice.',
  );
  expect(date.value).toBe('2027-01-10');
});
