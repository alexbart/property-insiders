import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { apiClient } from '@/lib/api';
import { NewPasswordFields, readPassword } from './NewPasswordFields';

export function ForgotPasswordPage({ purpose = 'recovery' }: { purpose?: 'activation' | 'recovery' }): JSX.Element {
  const [step, setStep] = useState<'request' | 'confirm' | 'done'>('request');
  const [outbox, setOutbox] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const activate = purpose === 'activation';
  const path = '/auth/password/' + purpose;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (step === 'request') {
        const { data: result } = await apiClient.post<{ delivery: string }>(path, { email: String(data.get('email')).trim() }, {
          validateStatus: status => status === 202,
        });
        setOutbox(result.delivery === 'outbox');
        setStep('confirm');
      } else {
        const token = String(data.get('token')).trim();
        const password = readPassword(data);
        await apiClient.post(path + '/confirm', { token, password }, {
          validateStatus: status => status === 204,
        });
        setStep('done');
      }
    } catch (err) {
      const { status } = err as { status?: number };
      setError(status === 429 ? 'Too many requests. Please wait before trying again.'
        : err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="min-h-screen flex items-center justify-center bg-gray-50 px-4 py-12">
    <Card className="w-full max-w-md p-8 space-y-6">
      <h1 className="text-2xl font-bold text-gray-900">{activate ? 'Activate your account' : 'Reset your password'}</h1>
      {step === 'done' ? <p role="status">Your password is ready. Sign in with your new password.</p> :
        <form key={step} onSubmit={submit} className="space-y-5">
          {step === 'request' ? <>
            <p>Enter your account email to request a one-time code.</p>
            <Input label="Email address" type="email" name="email" autoComplete="email" required />
          </> : <>
            <p role="status">{outbox
              ? 'If eligible, ask the rehearsal operator for the code in the private local outbox.'
              : 'If eligible, check your email and spam folder for your one-time code.'} Only the latest code works. Codes expire after 15 minutes.</p>
            <Input name="token" label="One-time code" required autoComplete="one-time-code" spellCheck={false} />
            <NewPasswordFields />
          </>}
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <Button className="w-full" type="submit" loading={busy}>
            {step === 'request' ? 'Request code' : activate ? 'Activate account' : 'Reset password'}
          </Button>
          <button type="button" disabled={busy} className="text-primary-700" onClick={() => {
            setError('');
            setStep(step === 'request' ? 'confirm' : 'request');
          }}>{step === 'request' ? 'I already have a code' : 'Request another code'}</button>
        </form>}
      <Link className="block font-medium text-primary-700" to="/login">Back to sign in</Link>
    </Card>
  </main>;
}
