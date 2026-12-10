import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../src/App';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('browses and opens a filtered listing without an authentication session', async () => {
  const rental = {
    id: '3e1e52ce-6bd9-4eef-a068-f705cfb0e677',
    title: 'Ravine rental',
    kind: 'RENTAL',
    area: 'Eldama Ravine',
    price: '12000',
    description: 'One-bedroom home near town',
    acreage: null,
    unitType: 'ONE_BEDROOM',
    photoIds: [],
  };
  const land = {
    id: '7531cf04-b082-4bdd-9939-b802d1dbcb99',
    title: 'Ravine parcel',
    kind: 'LAND',
    area: 'Eldama Ravine',
    price: '500000',
    description: 'Half an acre near the main road',
    acreage: '0.5',
    unitType: null,
    photoIds: [],
  };
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/' + land.id)) return Response.json(land);
    return Response.json({
      listings: url.includes('kind=LAND') ? [land] : [rental, land],
      hasMore: false,
    });
  });
  vi.stubGlobal('fetch', fetch);
  render(
    <MemoryRouter initialEntries={['/browse']}>
      <App />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole('link', { name: rental.title }),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Listing type'), {
    target: { value: 'LAND' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  const landLink = await screen.findByRole('link', { name: land.title });
  expect(
    screen.queryByRole('link', { name: rental.title }),
  ).not.toBeInTheDocument();
  fireEvent.click(landLink);
  expect(
    await screen.findByRole('heading', { name: land.title }),
  ).toBeInTheDocument();
  expect(screen.getByText(land.description)).toBeInTheDocument();
  expect(
    fetch.mock.calls.every(([url]) => url.includes('/public/listings')),
  ).toBe(true);
});
