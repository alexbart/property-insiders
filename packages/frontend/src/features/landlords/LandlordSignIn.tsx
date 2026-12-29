import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { apiClient } from '@/lib/api';

export function LandlordSignIn({ id, linked, onChange }: { id: string; linked: boolean; onChange: () => Promise<void> }): JSX.Element {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function change(action: 'REVOKE' | 'RESTORE'): Promise<void> {
    setBusy(true);
    setMessage('');
    try {
      const { data } = await apiClient.post<{ status: string }>(
        `/landlords/${id}/sign-in`,
        { action },
      );
      await onChange();
      setMessage(data.status === 'ACTIVE' ? 'Application sign-in is active.' : 'Application sign-in is revoked.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Sign-in change failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mt-6 p-4">
      <h2 className="text-lg font-semibold">Landlord sign-in</h2>
      {linked ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => void change('REVOKE')}>Revoke sign-in</Button>
          <Button disabled={busy} onClick={() => void change('RESTORE')}>Restore sign-in</Button>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <p>Ask an administrator to link an active local profile before the landlord requests activation.</p>
        </div>
      )}
      <p aria-live="polite" className="mt-2">{message}</p>
    </Card>
  );
}