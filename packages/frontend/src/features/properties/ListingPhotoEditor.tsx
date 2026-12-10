import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/features/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { apiClient } from '@/lib/api';
import { getProperty, type PropertyMedia } from './api';
import {
  isSupportedPropertyPhoto,
  PropertyPhotoPreview,
  propertyPhotoUploadError,
  supportedTypes,
  uploadPropertyPhoto,
} from './PropertyPhotoGallery';

export function ListingPhotoEditor({ listing, onClose, onSave }: {
  listing: { id: string; propertyId: string; title: string; status: string; photoIds: string[] };
  onClose: () => void;
  onSave: () => void;
}) {
  const { hasPermission } = useAuth();
  const [photos, setPhotos] = useState<PropertyMedia[]>();
  const [selected, setSelected] = useState(listing.photoIds);
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const canUpload = hasPermission('property:read') && hasPermission('property:update');
  const endpoint = '/properties/' + listing.propertyId + '/photos';
  const missing = selected.filter((id) => photos && !photos.some((photo) => photo.id === id));
  const changed = selected.length !== listing.photoIds.length ||
    selected.some((id, index) => id !== listing.photoIds[index]);

  useEffect(() => {
    let current = true;
    void getProperty(listing.propertyId).then((property) => {
      if (current) setPhotos((property.media ?? []).filter((photo) => photo.storageKey.startsWith('cloudinary:')));
    }).catch(() => {
      if (current) setError('Could not load the property gallery. Reopen the editor to retry.');
    });
    return () => { current = false; };
  }, [listing.propertyId]);

  async function upload() {
    if (!file || busy || !canUpload) return;
    setError('');
    setNotice('');
    if (!isSupportedPropertyPhoto(file)) {
      setError('Choose a JPEG, PNG, or WebP photo up to 3 MB.');
      return;
    }
    setBusy(true);
    try {
      const photo = await uploadPropertyPhoto(listing.propertyId, file);
      setPhotos((current) => [...(current ?? []), photo]);
      if (picker.current) picker.current.value = '';
      setFile(undefined);
      setNotice('Photo added to the property gallery. Select it to include it in the listing.');
    } catch (cause) {
      setError(propertyPhotoUploadError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!changed || busy || missing.length) return;
    setError('');
    setBusy(true);
    try {
      await apiClient.patch('/admin/listings/' + listing.id + '/photos', {
        photoIds: selected,
        expectedPhotoIds: listing.photoIds,
      });
      onSave();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the listing photos.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      isOpen
      onClose={() => { if (!busy) onClose(); }}
      title="Review / Edit listing photos"
      description={listing.title}
      size="full"
    >
      <div className="space-y-4 p-4">
        <p>Choose up to eight photos for public display. The cover appears on the catalogue card.</p>
        {listing.status === 'PUBLISHED' && <p>Saving updates the published listing immediately.</p>}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {missing.length > 0 && (
          <Button disabled={busy} variant="outline" onClick={() => setSelected((ids) => ids.filter((id) => !missing.includes(id)))}>
            Unselect unavailable photos ({missing.length})
          </Button>
        )}
        {!photos && !error && <p role="status">Loading gallery…</p>}
        {photos?.length === 0 && <p>No photos are available for this property.</p>}
        {photos && canUpload && (
          <div className="flex flex-wrap items-end gap-2">
            <Input ref={picker} label="Replacement photo" type="file" accept={supportedTypes.join(',')}
              disabled={busy} onChange={(event) => setFile(event.target.files?.[0])} />
            <Button disabled={busy || !file} onClick={() => void upload()}>Upload replacement</Button>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {photos?.map((photo) => {
            const checked = selected.includes(photo.id);
            const cover = selected[0] === photo.id;
            return (
              <div key={photo.id} className="space-y-2 rounded-lg border p-2">
                <PropertyPhotoPreview photo={photo} endpoint={endpoint} showPrimary={false} />
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={checked} disabled={busy || (!checked && selected.length >= 8)}
                    aria-label={'Show publicly: ' + photo.fileName}
                    onChange={(event) => setSelected(event.target.checked
                      ? [...selected, photo.id] : selected.filter((id) => id !== photo.id))} />
                  Show publicly
                </label>
                {cover ? <p className="font-semibold">Cover photo</p> : checked && (
                  <Button size="sm" variant="outline" disabled={busy}
                    aria-label={'Set as cover: ' + photo.fileName}
                    onClick={() => setSelected([photo.id, ...selected.filter((id) => id !== photo.id)])}>
                    Set as cover
                  </Button>
                )}
              </div>
            );
          })}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !photos || !changed || !!missing.length} onClick={() => void save()}>
            {listing.status === 'PUBLISHED' ? 'Update public photos' : 'Save draft photos'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
