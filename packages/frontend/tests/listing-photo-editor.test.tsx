import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ListingPhotoEditor } from '@/features/properties/ListingPhotoEditor';

const mocks = vi.hoisted(() => ({
  patch: vi.fn().mockResolvedValue({}),
  getProperty: vi.fn(),
  upload: vi.fn(),
}));
vi.mock('@/features/auth/AuthContext', () => ({ useAuth: () => ({ hasPermission: () => true }) }));
vi.mock('@/lib/api', () => ({ apiClient: { patch: mocks.patch } }));
vi.mock('@/features/properties/api', () => ({ getProperty: mocks.getProperty }));
vi.mock('@/features/properties/PropertyPhotoGallery', () => ({
  PropertyPhotoPreview: ({ photo }: { photo: { fileName: string } }) => <span>{photo.fileName}</span>,
  isSupportedPropertyPhoto: () => true,
  supportedTypes: ['image/png'],
  uploadPropertyPhoto: mocks.upload,
}));

it('keeps uploads private until explicitly selected and saves the new cover first', async () => {
  mocks.getProperty.mockResolvedValue({
    media: [{ id: 'original', fileName: 'original.png', storageKey: 'cloudinary:original' }],
  });
  mocks.upload.mockResolvedValue({ id: 'replacement', fileName: 'replacement.png' });
  const onSave = vi.fn();
  render(<ListingPhotoEditor
    listing={{ id: 'listing', propertyId: 'property', title: 'Tagged listing', status: 'PUBLISHED', photoIds: ['original'] }}
    onSave={onSave} onClose={() => {}}
  />);
  expect(await screen.findByRole('checkbox', { name: 'Show publicly: original.png' })).toBeChecked();
  fireEvent.change(screen.getByLabelText('Replacement photo'), {
    target: { files: [new File(['image'], 'replacement.png', { type: 'image/png' })] },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Upload replacement' }));
  const replacement = await screen.findByRole('checkbox', { name: 'Show publicly: replacement.png' });
  expect(replacement).not.toBeChecked();
  expect(mocks.patch).not.toHaveBeenCalled();
  fireEvent.click(replacement);
  fireEvent.click(screen.getByRole('button', { name: 'Set as cover: replacement.png' }));
  fireEvent.click(screen.getByRole('button', { name: 'Update public photos' }));
  await screen.findByText('Cover photo');
  expect(mocks.patch).toHaveBeenCalledWith('/admin/listings/listing/photos', {
    photoIds: ['replacement', 'original'],
    expectedPhotoIds: ['original'],
  });
  await vi.waitFor(() => expect(onSave).toHaveBeenCalledOnce());
});
