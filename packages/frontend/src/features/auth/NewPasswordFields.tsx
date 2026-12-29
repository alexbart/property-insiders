import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Input } from '@/components/ui/Input';

function PasswordField({ label, name }: { label: string; name: string }): JSX.Element {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  const description = name === 'confirmation' ? 'password confirmation' : 'new password';
  return <Input label={label} name={name} type={visible ? 'text' : 'password'} autoComplete="new-password"
    required minLength={8} maxLength={256} helperText={name === 'newPassword' ? 'Use 8 to 256 characters.' : ''}
    rightIcon={
      <button type="button" className="p-2 -mr-2 text-gray-500 hover:text-gray-800 focus-ring"
        aria-label={(visible ? 'Hide ' : 'Show ') + description} onClick={() => setVisible(value => !value)}>
        <Icon className="w-5 h-5" aria-hidden="true" />
      </button>
    } />;
}

export function NewPasswordFields(): JSX.Element {
  return <>
    <PasswordField label="New password" name="newPassword" />
    <PasswordField label="Confirm new password" name="confirmation" />
  </>;
}

export function readPassword(data: FormData): string {
  const password = String(data.get('newPassword') ?? '');
  if (password.length < 8 || password.length > 256) throw new Error('Use 8 to 256 characters.');
  if (password !== data.get('confirmation')) throw new Error('The passwords do not match.');
  if (password === data.get('password')) throw new Error('Choose a different password.');
  return password;
}
