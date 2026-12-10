import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { EntitySelector, type EntityOption } from '../src/components/ui/EntitySelector';

it('keeps the chosen reference and ignores results from a superseded query', async () => {
  let resolveOld!: (items: EntityOption[]) => void;
  const search = vi.fn().mockImplementationOnce(() => new Promise<EntityOption[]>((resolve) => { resolveOld = resolve; }))
    .mockResolvedValueOnce([{ id: 'new', label: 'TEN-02 · Sam Example' }]);
  const onChange = vi.fn();
  render(<EntitySelector label="Tenant" value="chosen" selected={{ id: 'chosen', label: 'TEN-01 · Sam Example' }} search={search} onChange={onChange} />);
  const input = screen.getByLabelText('Search tenant');
  fireEvent.change(input, { target: { value: 'first' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  fireEvent.change(input, { target: { value: 'Sam Example' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await screen.findByRole('option', { name: 'TEN-02 · Sam Example' });
  await act(async () => resolveOld([{ id: 'old', label: 'TEN-03 · Stale choice' }]));
  expect(screen.queryByRole('option', { name: /Stale choice/ })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Tenant')).toHaveValue('chosen');
  fireEvent.change(screen.getByLabelText('Tenant'), { target: { value: 'new' } });
  expect(onChange).toHaveBeenCalledWith('new');
});

it('keeps the vendor property in form data after a search with no matches', async () => {
  const search = vi.fn().mockResolvedValueOnce([{ id: 'property-1', label: 'PROP-01 · Example Court' }]).mockResolvedValueOnce([]);
  const { container } = render(<form><EntitySelector label="Property" name="propertyId" required search={search} /></form>);
  const input = screen.getByLabelText('Search property');
  const picker = screen.getByLabelText('Property');
  fireEvent.change(input, { target: { value: 'PROP-01' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByRole('option', { name: 'PROP-01 · Example Court' });
  fireEvent.change(picker, { target: { value: 'property-1' } });
  fireEvent.change(input, { target: { value: 'unknown property' } });
  expect(picker).toHaveValue('property-1');
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByText('No matching records.');
  expect(new FormData(container.querySelector('form')!).get('propertyId')).toBe('property-1');
  fireEvent.change(picker, { target: { value: '' } });
  expect(picker).toHaveValue('');
});

it('preloads enabled options and restores them after clearing a search', async () => {
  const search = vi.fn()
    .mockResolvedValueOnce([{ id: 'unit-1', label: 'A101' }])
    .mockResolvedValueOnce([]);
  const { rerender } = render(<EntitySelector label="Available unit" disabled preload search={search} />);
  expect(search).not.toHaveBeenCalled();
  rerender(<EntitySelector label="Available unit" preload search={search} />);
  await screen.findByRole('option', { name: 'A101' });
  expect(search).toHaveBeenCalledWith('');
  fireEvent.change(screen.getByLabelText('Available unit'), { target: { value: 'unit-1' } });
  const searchInput = screen.getByLabelText('Search available unit');
  fireEvent.change(searchInput, { target: { value: 'unknown' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByText('No matching records.');
  expect(screen.getByLabelText('Available unit')).toHaveValue('unit-1');
  fireEvent.change(searchInput, { target: { value: '' } });
  expect(screen.getByRole('option', { name: 'A101' })).toBeInTheDocument();
});
