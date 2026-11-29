import { useAuth } from '@/features/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { twMerge } from 'tailwind-merge';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';

interface SessionExpiredProps {
  className?: string;
  onRetry?: () => void;
}

export function SessionExpired({ className, onRetry }: SessionExpiredProps): JSX.Element {
  const { loading: authLoading } = useAuth();

  const handleLogin = () => {
    window.location.href = '/login';
  };

  const handleRetry = () => {
    if (onRetry) {
      onRetry();
    } else {
      window.location.reload();
    }
  };

  return (
    <div className={twMerge('min-h-screen flex items-center justify-center bg-gray-50 px-4', className)}>
      <div className="max-w-md w-full bg-white rounded-xl shadow-sm border border-gray-200 p-8 text-center">
        <div className="w-16 h-16 mx-auto mb-6 rounded-full bg-amber-100 flex items-center justify-center">
          <AlertCircle className="w-8 h-8 text-amber-600" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-bold text-gray-900 mb-2">Session Expired</h1>
        <p className="text-gray-600 mb-8">
          Your session has expired. Please sign in again to continue.
        </p>
        <div className="space-y-3">
          <Button
            variant="primary"
            className="w-full"
            size="lg"
            onClick={handleLogin}
            disabled={authLoading}
          >
            {authLoading ? (
              <>
                <Spinner size="sm" color="white" className="mr-2" />
                Signing in...
              </>
            ) : (
              'Sign In Again'
            )}
          </Button>
          <Button
            variant="outline"
            className="w-full"
            size="lg"
            onClick={handleRetry}
          >
            <RefreshCw className="w-4 h-4 mr-2" aria-hidden="true" />
            Refresh Page
          </Button>
        </div>
        <p className="mt-6 text-sm text-gray-500">
          You will be redirected to the login page automatically.
        </p>
      </div>
    </div>
  );
}

interface SessionExpiredGuardProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
}

export function SessionExpiredGuard({ children, fallback }: SessionExpiredGuardProps): React.ReactNode {
  const { loading } = useAuth();
  const [sessionExpired, setSessionExpired] = useState(false);

  useEffect(() => {
    const handle401 = () => {
      setSessionExpired(true);
    };

    window.addEventListener('session:expired', handle401);
    return () => window.removeEventListener('session:expired', handle401);
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  if (sessionExpired) {
    return fallback ?? <SessionExpired />;
  }

  return <>{children}</>;
}