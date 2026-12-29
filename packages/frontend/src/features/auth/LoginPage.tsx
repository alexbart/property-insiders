import { NewPasswordFields, readPassword } from './NewPasswordFields';
import { uatPasswordEnabled } from '@/lib/uat-password';
import { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card } from '@/components/ui/Card';
import { Alert } from '@/components/ui/Alert';
import { Mail, Lock, Eye, EyeOff } from 'lucide-react';

export function LoginPage(): JSX.Element {
  const navigate = useNavigate();
  const location = useLocation();
  const { login, loading: authLoading } = useAuth();

  const [mfa, setMfa] = useState(false);
  const [rotate, setRotate] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const from = (location.state as { from?: Location })?.from?.pathname || '/';

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);

    try {
      const replacement = rotate ? readPassword(new FormData(e.currentTarget)) : undefined;
      const otp = mfa ? String(new FormData(e.currentTarget).get('otp')) : undefined;
      await login(email.trim(), password, replacement, otp);
      navigate(from, { replace: true });
    } catch (err) {
      if ((err as { code?: string }).code === 'MFA_REQUIRED') {
        setMfa(true);
        setShowPassword(false);
        return;
      }
      if ((err as { code?: string }).code === 'PASSWORD_CHANGE_REQUIRED') {
        setShowPassword(false);
        setRotate(true);
        return;
      }
      const errorMessage = err instanceof Error ? err.message : 'Login failed. Please try again.';
      setError(errorMessage);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full space-y-8">
        <div>
          {logoFailed ? (
            <div aria-hidden="true" className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg bg-primary-600">
              <span className="text-xl font-bold text-white">PI</span>
            </div>
          ) : (
            <img
              src="https://res.cloudinary.com/dqumfdwvz/image/upload/v1795848824/propertyinsiders_mogp0s.jpg"
              alt="Property Insiders logo"
              referrerPolicy="no-referrer"
              className="mx-auto h-20 max-w-48 object-contain"
              onError={() => setLogoFailed(true)}
            />
          )}
          <h2 className="mt-6 text-center text-3xl font-extrabold text-gray-900">Sign in to Property Insiders</h2>
          <p className="mt-2 text-center text-sm text-gray-600">
            {!uatPasswordEnabled && <>
            <a href="/auth/activate" className="font-medium text-primary-600 hover:text-primary-500">Activate account</a>
            <span aria-hidden="true"> · </span>
            <a href="/auth/forgot-password" className="font-medium text-primary-600 hover:text-primary-500">
              Reset password
            </a>
            <span aria-hidden="true"> · </span>
            </>}
            <a href="/browse" className="font-medium text-primary-600 hover:text-primary-500">Browse rentals and land</a>
          </p>
        </div>

        <Card className="p-8">
          <form className="space-y-6" onSubmit={handleSubmit}>
            {error && (
              <Alert variant="danger" className="mb-4">
                {error}
              </Alert>
            )}

            <div className="space-y-4">
              <div>
                <label htmlFor="email" className="sr-only">Email address</label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); setRotate(false); setMfa(false); }}
                  placeholder="Email address"
                  leftIcon={<Mail className="w-5 h-5 text-gray-400" />}
                  disabled={isLoading || authLoading}
                />
              </div>

              <div>
                <label htmlFor="password" className="sr-only">Password</label>
                <div className="relative">
                  <Input
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password"
                    leftIcon={<Lock className="w-5 h-5 text-gray-400" />}
                    disabled={isLoading || authLoading}
                  />
                  <button
                    type="button"
                    className="absolute inset-y-0 right-0 pr-3 flex items-center"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? (
                      <EyeOff className="w-5 h-5 text-gray-400 hover:text-gray-600" />
                    ) : (
                      <Eye className="w-5 h-5 text-gray-400 hover:text-gray-600" />
                    )}
                  </button>
                </div>
              </div>
            </div>

            {rotate && <>
              <p role="status">Replace your temporary password before signing in.</p>
              <NewPasswordFields />
            </>}
            {mfa && <Input label="Authenticator code" name="otp" inputMode="numeric"
              autoComplete="one-time-code" pattern="[0-9]{6}" required maxLength={6}
              helperText="Enter the six digits from your authenticator app." />}
            <div>
              <Button
                type="submit"
                className="w-full"
                size="lg"
                loading={isLoading || authLoading}
              >
                {rotate ? 'Change password and sign in' : 'Sign in'}
              </Button>
            </div>
          </form>
        </Card>

        <p className="text-center text-sm text-gray-500">
          Property Insiders Commercial Agency Ltd. &copy; {new Date().getFullYear()}
        </p>
      </div>
    </div>
  );
}