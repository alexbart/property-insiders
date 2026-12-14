import { useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { EntitySelector } from '@/components/ui/EntitySelector';
import { Modal } from '@/components/ui/Modal';
import { listLandlords } from '@/features/landlords/api';
import { addOwnershipShare } from './api';

async function searchLandlords(search: string) {
  const { landlords } = await listLandlords({
    status: 'ACTIVE',
    limit: 25,
    search,
  });
  return landlords.map(({ id, name, email }) => ({
    id,
    label: email ? name + ' · ' + email : name,
  }));
}

export function AddOwnershipShare({
  propertyId,
  onSaved,
}: {
  propertyId: string;
  onSaved: () => void;
}) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  function close() {
    if (!saving) setOpen(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const fields = new FormData(event.currentTarget);
    const landlordId = String(fields.get('landlord') ?? '');
    const percentage = Number(fields.get('percentage'));
    const startDate = String(fields.get('startDate') ?? '');
    const endDate = String(fields.get('endDate') ?? '');
    const notes = String(fields.get('notes') ?? '').trim();
    if (endDate && endDate < startDate) {
      setError('End date must be on or after the start date.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      await addOwnershipShare(propertyId, {
        landlordId,
        percentage,
        startDate: startDate + 'T00:00:00.000Z',
        ...(endDate ? { endDate: endDate + 'T00:00:00.000Z' } : {}),
        ...(notes ? { notes } : {}),
      });
      setOpen(false);
      onSaved();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Could not add the ownership share.',
      );
    } finally {
      setSaving(false);
    }
  }

  const input = 'rounded border px-3 py-2';
  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          setError('');
          setOpen(true);
        }}
      >
        Add Ownership Share
      </Button>
      <Modal
        isOpen={open}
        onClose={close}
        title="Add Ownership Share"
        closeOnOverlayClick={!saving}
        showCloseButton={!saving}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" onClick={close} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form={formId} disabled={saving}>
              {saving ? 'Saving…' : 'Save ownership share'}
            </Button>
          </div>
        }
      >
        {open && (
          <form id={formId} className="grid gap-3" onSubmit={(event) => void submit(event)}>
            <EntitySelector
              label="Landlord"
              name="landlord"
              required
              disabled={saving}
              controlClass={input}
              search={searchLandlords}
              preload
            />
            <label className="grid gap-1">
              Ownership percentage
              <input
                className={input}
                name="percentage"
                type="number"
                min="0.01"
                max="100"
                step="0.01"
                required
                disabled={saving}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1">
                Start date
                <input
                  className={input}
                  name="startDate"
                  type="date"
                  required
                  disabled={saving}
                />
              </label>
              <label className="grid gap-1">
                End date (optional)
                <input
                  className={input}
                  name="endDate"
                  type="date"
                  disabled={saving}
                />
              </label>
            </div>
            <label className="grid gap-1">
              Notes (optional)
              <textarea
                className={input}
                name="notes"
                maxLength={500}
                disabled={saving}
              />
            </label>
            {error && (
              <p role="alert" className="text-red-700">
                {error}
              </p>
            )}
          </form>
        )}
      </Modal>
    </>
  );
}
