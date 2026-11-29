import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/features/auth/AuthContext';
import { confirmDialog } from '@/lib/dialog';
import { leaseApi, message } from './api';

export function UnitLeaseHandover({
  id,
  status,
}: {
  id: string;
  status: string;
}) {
  const { hasRole, hasPermission } = useAuth();
  const [current, setCurrent] = useState(status);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  if (!hasRole('ADMIN') || !hasPermission('lease:terminate')) return null;
  if (!notice && !['PENDING_VACATION', 'PENDING_INSPECTION'].includes(current))
    return null;
  const step = current === 'PENDING_VACATION' ? 'vacated' : 'ready';
  async function submit() {
    if (
      !(await confirmDialog({
        title: 'Confirm handover',
        message:
          step === 'vacated'
            ? 'Confirm the previous tenant has vacated the unit?'
            : 'Confirm the inspected unit is ready for occupancy?',
        confirmText: 'Confirm',
      }))
    )
      return;
    setBusy(true);
    try {
      const result = await leaseApi.handover(id, step);
      setCurrent(result.data.status);
      setNotice(`Unit status is now ${result.data.status}.`);
    } catch (cause) {
      setNotice(message(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-2">
      <h2 className="font-semibold">Lease handover</h2>
      {notice && <p role="status">{notice}</p>}
      {['PENDING_VACATION', 'PENDING_INSPECTION'].includes(current) && (
        <Button
          disabled={busy}
          onClick={() => {
            void submit();
          }}
        >
          {step === 'vacated' ? 'Confirm unit vacated' : 'Confirm unit ready'}
        </Button>
      )}
    </section>
  );
}
