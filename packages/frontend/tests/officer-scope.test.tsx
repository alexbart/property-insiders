import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { AssignedPropertiesPage } from '../src/features/officer-scope/OfficerScopePages';

const get = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/api', () => ({ apiClient: { get } }));

it('shows assigned property summaries and searches only the scoped endpoint', async () => {
  get.mockResolvedValueOnce({ data: { next: null, items: [
    { id: 'one', reference: 'P-01', name: 'Ravine Flats', officerLocation: { name: 'Eldama Ravine' } },
  ] } }).mockResolvedValueOnce({ data: { next: null, items: [] } });
  render(<MemoryRouter><AssignedPropertiesPage /></MemoryRouter>);
  expect(await screen.findByRole('link', { name: 'Ravine Flats' })).toHaveAttribute('href', '/assigned-properties/one');
  fireEvent.change(screen.getByRole('textbox', { name: 'Search by name or reference' }), { target: { value: 'Nakuru' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await waitFor(() => expect(get).toHaveBeenLastCalledWith('/officer/properties', { params: { search: 'Nakuru' } }));
  expect(await screen.findByText('No assigned properties match your search.')).toBeVisible();
  expect(screen.queryByText('Ravine Flats')).not.toBeInTheDocument();
});
