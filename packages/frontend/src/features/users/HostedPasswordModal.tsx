import { useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { changeHostedPassword } from './api';
import type { User } from './types';

export function HostedPasswordModal({ user, onClose, onSuccess }: {
  user: User;
  onClose: () => void;
  onSuccess: () => void;
}): JSX.Element {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (saving || password.length < 8 || password !== confirmation) return;
    setSaving(true);
    setError(null);
    try {
      await changeHostedPassword(user.id, password);
      onSuccess();
    } catch (cause) {
      setPassword('');
      setConfirmation('');
      setError(cause instanceof Error ? cause.message : 'Could not change the password');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal isOpen onClose={() => { if (!saving) onClose(); }} title="Change password">
      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <p>Set a new sign-in password for <strong>{user.email}</strong>.</p>
        {error && <Alert variant="danger">{error}</Alert>}
        <Input label="New password" type="password" autoComplete="new-password" required
          minLength={8} maxLength={128} disabled={saving} value={password}
          onChange={(event) => setPassword(event.target.value)} />
        <Input label="Confirm new password" type="password" autoComplete="new-password" required
          minLength={8} maxLength={128} disabled={saving} value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)} />
        {confirmation && password !== confirmation && <p role="status">The passwords must match.</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={saving} disabled={saving || password.length < 8 || password !== confirmation}>Save password</Button>
        </div>
      </form>
    </Modal>
  );
}
