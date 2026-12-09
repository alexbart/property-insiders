import { useId, useState, type FormEvent } from 'react';
import { Eye, EyeOff } from 'lucide-react';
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
        <PasswordField label="New password" visibilityLabel="new password"
          disabled={saving} value={password} onChange={setPassword} />
        <PasswordField label="Confirm new password" visibilityLabel="password confirmation"
          disabled={saving} value={confirmation} onChange={setConfirmation} />
        {confirmation && password !== confirmation && <p role="status">The passwords must match.</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={saving} disabled={saving || password.length < 8 || password !== confirmation}>Save password</Button>
        </div>
      </form>
    </Modal>
  );
}

function PasswordField({ label, visibilityLabel, disabled, value, onChange }: {
  label: string;
  visibilityLabel: string;
  disabled: boolean;
  value: string;
  onChange: (value: string) => void;
}): JSX.Element {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const shown = visible && !disabled;
  const Icon = shown ? EyeOff : Eye;

  return (
    <Input id={id} label={label} type={shown ? 'text' : 'password'} autoComplete="new-password" required
      minLength={8} maxLength={128} disabled={disabled} value={value}
      onChange={(event) => onChange(event.target.value)}
      rightIcon={
        <button type="button" className="focus-ring rounded p-1 text-gray-500 hover:text-gray-700"
          aria-label={`${shown ? 'Hide' : 'Show'} ${visibilityLabel}`} aria-controls={id}
          disabled={disabled} onClick={() => setVisible((wasVisible) => !wasVisible)}>
          <Icon className="h-5 w-5" aria-hidden="true" />
        </button>
      }
    />
  );
}
