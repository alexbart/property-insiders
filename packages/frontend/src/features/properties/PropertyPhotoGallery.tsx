import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { Camera, UploadCloud, X } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { ConfirmModal } from '@/components/ui/Modal';
import { Card } from '@/components/ui/Card';
import type { Property, PropertyMedia } from './types';

export const supportedTypes = ['image/jpeg', 'image/png', 'image/webp'];
const photoLimit = 3 * 1024 * 1024;

export function isSupportedPropertyPhoto(file: File) {
  return supportedTypes.includes(file.type) && file.size > 0 && file.size <= photoLimit;
}

export async function uploadPropertyPhoto(propertyId: string, file: File) {
  const { data } = await apiClient.post<PropertyMedia>('/properties/' + propertyId + '/photos', file, {
    params: { name: file.name },
    headers: { 'Content-Type': file.type },
  });
  return data;
}

export function propertyPhotoUploadError(cause: unknown) {
  return isAxiosError<{ error?: { message?: string } }>(cause)
    ? cause.response?.data?.error?.message ?? 'Photo upload failed. Try again.'
    : 'Photo upload failed. Try again.';
}

export function PropertyPhotoPreview({ photo, endpoint, onRemove, showPrimary = true }: { photo: PropertyMedia; endpoint: string; onRemove?: () => void; showPrimary?: boolean }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = '';
    void apiClient.get<Blob>(endpoint + '/' + photo.id, { responseType: 'blob', signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(data);
        setUrl(objectUrl);
      }).catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [endpoint, photo.id]);

  return (
    <figure className="relative overflow-hidden rounded-lg border border-gray-200">
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={'Remove ' + photo.fileName}
          className="absolute right-2 top-2 z-10 rounded-full bg-slate-950/80 p-1.5 text-white hover:bg-slate-950 focus-ring">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      <div className="grid aspect-video place-items-center bg-gray-50">
        {url ? <img src={url} alt={photo.fileName} className="h-full w-full object-contain" onError={() => setFailed(true)} hidden={failed} /> :
          !failed && <p className="text-sm text-gray-600">Loading photo…</p>}
        {failed && <p className="p-2 text-sm text-gray-600">Photo unavailable.</p>}
      </div>
      <figcaption className="flex items-center justify-between gap-2 px-3 py-2 text-sm text-gray-700">
        <span className="min-w-0 truncate" title={photo.fileName}>{photo.fileName}</span>
        {showPrimary && photo.isPrimary && <span className="rounded bg-primary-50 px-2 py-0.5 text-xs text-primary-700">Primary</span>}
      </figcaption>
    </figure>
  );
}

export function PropertyPhotoGallery({ property, canUpload }: { property: Property; canUpload: boolean }) {
  const [added, setAdded] = useState<PropertyMedia[]>([]);
  const [file, setFile] = useState<File>();
  const [removed, setRemoved] = useState<string[]>([]);
  const [removeCandidate, setRemoveCandidate] = useState<PropertyMedia>();
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const allPhotos = [...(property.media ?? []), ...added];
  const primaryRemoved = allPhotos.some((photo) => photo.isPrimary && removed.includes(photo.id));
  const photos = allPhotos
    .filter((photo, index, all) => !removed.includes(photo.id) && photo.storageKey.startsWith('cloudinary:') && all.findIndex(({ id }) => id === photo.id) === index)
    .sort((left, right) => Number(right.isPrimary) - Number(left.isPrimary) || left.sortOrder - right.sortOrder);
  const endpoint = '/properties/' + property.id + '/photos';

  function selectPhoto(next: File | undefined) {
    setFile(next);
    setError('');
    setNotice('');
  }

  async function removePhoto() {
    if (!removeCandidate || removing) return;
    setRemoving(true);
    setError('');
    setNotice('');
    try {
      await apiClient.delete(endpoint + '/' + removeCandidate.id);
      setRemoved((current) => [...current, removeCandidate.id]);
      setRemoveCandidate(undefined);
      setNotice('Photo removed.');
    } catch {
      setError('The photo could not be removed. Try again.');
      setRemoveCandidate(undefined);
    } finally {
      setRemoving(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    const form = event.currentTarget;
    setError('');
    setNotice('');
    if (!isSupportedPropertyPhoto(file)) {
      setError('Choose a JPEG, PNG, or WebP photo up to 3 MB.');
      return;
    }
    setBusy(true);
    try {
      const data = await uploadPropertyPhoto(property.id, file);
      setAdded((current) => [...current, data]);
      setFile(undefined);
      form.reset();
      setNotice('Photo uploaded.');
    } catch (cause) {
      setError(propertyPhotoUploadError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-6">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900"><Camera className="h-5 w-5" aria-hidden="true" /> Photographs</h2>
      {canUpload && (
        <form onSubmit={(event) => void submit(event)} className="my-4 space-y-3">
          <label htmlFor="property-photo"
            onDragOver={(event) => { event.preventDefault(); }}
            onDrop={(event) => {
              event.preventDefault();
              if (!busy) selectPhoto(event.dataTransfer.files[0]);
            }}
            className="relative grid cursor-pointer justify-items-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center focus-within:ring-2 focus-within:ring-primary-500">
            <UploadCloud className="h-6 w-6 text-primary-700" aria-hidden="true" />
            <span className="text-sm font-semibold text-slate-900">Choose a property photo or drop it here</span>
            <span id="property-photo-limits" className="text-xs text-slate-600">JPEG, PNG, or WebP · up to 3 MB</span>
            <input id="property-photo" type="file" className="sr-only" accept={supportedTypes.join(',')}
              disabled={busy} aria-describedby="property-photo-limits"
              onChange={(event) => selectPhoto(event.currentTarget.files?.[0])} />
          </label>
          {file && (
            <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700">
              <span className="truncate">{file.name}</span>
              <button type="button" onClick={(event) => { event.currentTarget.form?.reset(); selectPhoto(undefined); }}
                disabled={busy} className="rounded p-1.5 focus-ring" aria-label="Clear selected photo">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
          <Button type="submit" disabled={!file || busy} loading={busy}>Upload photo</Button>
        </form>
      )}
      {error && <p role="alert" className="my-2 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="my-2 text-sm text-green-700">{notice}</p>}
      {photos.length === 0 ? <p className="mt-3 text-sm text-gray-600">No photos yet.</p> : (
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {photos.map((photo, index) => <PropertyPhotoPreview key={photo.id} photo={index === 0 && primaryRemoved ? { ...photo, isPrimary: true } : photo}
            endpoint={endpoint} {...(canUpload ? { onRemove: () => setRemoveCandidate(photo) } : {})} />)}
        </div>
      )}
      <ConfirmModal isOpen={Boolean(removeCandidate)} onClose={() => setRemoveCandidate(undefined)}
        onConfirm={() => void removePhoto()} title="Remove photo?"
        message="This photo will be removed from the property gallery." confirmText="Remove photo" variant="danger" loading={removing} />
    </Card>
  );
}
