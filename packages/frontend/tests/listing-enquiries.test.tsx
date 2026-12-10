import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { apiClient } from '@/lib/api';
import {
  ListingEnquiriesInbox,
  PublicEnquiry,
} from '../src/features/properties/ListingEnquiries';

vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasRole: () => false, hasPermission: () => false }),
}));

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  vi.unstubAllGlobals();
});

it('requests only the preferred contact detail and retries anonymously with the same key', async () => {
  const fetch = vi
    .fn<(url: string, options: RequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({ reference: 'reference-123' }, { status: 201 }),
    );
  vi.stubGlobal('fetch', fetch);
  render(<PublicEnquiry listingId="listing-123" title="Synthetic parcel" />);
  expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole('button', { name: 'Enquire about this listing' }),
  );
  expect(screen.getByLabelText('Phone number')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('How should we respond?'), {
    target: { value: 'EMAIL' },
  });
  expect(screen.queryByLabelText('Phone number')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Your name'), {
    target: { value: 'Synthetic user' },
  });
  fireEvent.change(screen.getByLabelText('Email address'), {
    target: { value: 'test@example.test' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send enquiry' }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: 'Send enquiry' }));
  expect(await screen.findByText('reference-123')).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(2);
  const first = fetch.mock.calls[0]![1];
  const second = fetch.mock.calls[1]![1];
  expect(second.credentials).toBe('omit');
  expect(second.headers).toEqual(first.headers);
  expect(second.body).toEqual(
    JSON.stringify({
      name: 'Synthetic user',
      contact: 'test@example.test',
      channel: 'EMAIL',
      message: '',
    }),
  );
});

it('lists all enquiry statuses in a register and opens contact details only on demand', async () => {
  const rows = ['NEW', 'ASSIGNED', 'IN_PROGRESS', 'CLOSED'].map(
    (status, index) => ({
      id: 'test-row-' + index,
      listingTitle: 'Synthetic listing ' + index,
      listingKind: index % 2 ? 'LAND' : 'RENTAL',
      channel: index % 2 ? 'EMAIL' : 'CALLBACK',
      status,
      listingPrice: '12500',
      currency: 'KES',
      revision: 0,
      createdAt: '2026-12-10T08:00:00.000Z',
      followUpAt: index === 1 ? '2026-12-11T08:30:00.000Z' : null,
      assignment:
        index === 1
          ? {
              user: {
                fullName: 'Synthetic Manager',
                email: 'manager@example.test',
              },
            }
          : null,
    }),
  );
  const contact = 'customer@example.test';
  vi.spyOn(apiClient, 'get').mockImplementation(async (path) => ({
    data: path.endsWith('/test-row-1')
      ? {
          ...rows[1],
          name: 'Synthetic customer',
          contact,
          message: null,
          events: [],
        }
      : { enquiries: rows, hasMore: false },
  }));
  render(
    <MemoryRouter>
      <ListingEnquiriesInbox />
    </MemoryRouter>,
  );
  const table = screen.getByRole('table', { name: 'Listing enquiry records' });
  expect(
    within(table).getByRole('columnheader', { name: 'Assigned to' }),
  ).toBeInTheDocument();
  for (const status of ['New', 'Assigned', 'In progress', 'Closed']) {
    expect(
      await within(table).findByRole('cell', { name: status, exact: true }),
    ).toBeInTheDocument();
  }
  expect(
    within(table).getByRole('cell', { name: 'Synthetic Manager' }),
  ).toBeInTheDocument();
  expect(screen.queryByText(contact)).not.toBeInTheDocument();
  fireEvent.click(
    within(table).getByRole('button', {
      name: 'Open enquiry for Synthetic listing 1 (email)',
    }),
  );
  expect(
    await within(
      await screen.findByRole('region', { name: 'Enquiry detail' }, {}, { timeout: 10000 }),
    ).findByText(contact),
  ).toBeInTheDocument();
}, 15000);
