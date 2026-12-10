import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PublicEnquiry } from '../src/features/properties/ListingEnquiries';

afterEach(() => {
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
