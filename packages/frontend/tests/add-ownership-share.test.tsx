import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AddOwnershipShare } from '@/features/properties/AddOwnershipShare';

const mocks = vi.hoisted(() => ({ add: vi.fn(), landlords: vi.fn() }));
vi.mock('@/features/properties/api', () => ({ addOwnershipShare: mocks.add }));
vi.mock('@/features/landlords/api', () => ({ listLandlords: mocks.landlords }));

it('submits an end-dated share for a selected active landlord and refreshes ownership', async () => {
  mocks.landlords.mockResolvedValue({
    landlords: [
      {
        id: 'rakinyi-fixture',
        name: 'Rakinyi UAT',
        email: 'rakinyi@property-insiders.com',
      },
    ],
  });
  mocks.add.mockResolvedValue({});
  const onSaved = vi.fn();
  render(
    <AddOwnershipShare propertyId="PROP-2026-0001-fixture" onSaved={onSaved} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Add Ownership Share' }));
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Add Ownership Share' }),
  );
  await dialog.findByRole('option', { name: /Rakinyi UAT/ });
  fireEvent.change(dialog.getByLabelText('Landlord', { exact: true }), {
    target: { value: 'rakinyi-fixture' },
  });
  fireEvent.change(dialog.getByLabelText('Ownership percentage'), {
    target: { value: '1' },
  });
  fireEvent.change(dialog.getByLabelText('Start date'), {
    target: { value: '2026-12-12' },
  });
  fireEvent.change(dialog.getByLabelText('End date (optional)'), {
    target: { value: '2026-12-11' },
  });
  fireEvent.click(dialog.getByRole('button', { name: 'Save ownership share' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent(
    'End date must be on or after the start date.',
  );
  expect(mocks.add).not.toHaveBeenCalled();

  fireEvent.change(dialog.getByLabelText('End date (optional)'), {
    target: { value: '2026-12-13' },
  });
  fireEvent.click(dialog.getByRole('button', { name: 'Save ownership share' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(mocks.add).toHaveBeenCalledWith('PROP-2026-0001-fixture', {
    landlordId: 'rakinyi-fixture',
    percentage: 1,
    startDate: '2026-12-12T00:00:00.000Z',
    endDate: '2026-12-13T00:00:00.000Z',
  });
});

it.each(['Cancel', 'Close'])('dismisses the ownership dialog using %s', async (action) => {
  mocks.landlords.mockResolvedValue({ landlords: [] });
  render(<AddOwnershipShare propertyId="property-fixture" onSaved={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Add Ownership Share' }));

  const dialog = await screen.findByRole('dialog', { name: 'Add Ownership Share' });
  const saveButton = within(dialog).getByRole('button', { name: 'Save ownership share' }) as HTMLButtonElement;
  const cancelButton = within(dialog).getByRole('button', { name: 'Cancel' });
  expect(saveButton.form).toContainElement(within(dialog).getByLabelText('Ownership percentage'));
  expect(saveButton.closest('footer')).toContainElement(cancelButton);
  expect(saveButton.form).not.toContainElement(saveButton);

  fireEvent.click(within(dialog).getByRole('button', { name: action, exact: true }));
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
});
