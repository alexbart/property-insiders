import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Lock, ArrowLeft } from 'lucide-react';

export function ForbiddenPage(): JSX.Element {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="text-center max-w-md">
        <div className="w-16 h-16 mx-auto mb-6 rounded-full bg-amber-100 flex items-center justify-center">
          <Lock className="w-8 h-8 text-amber-600" />
        </div>
        <h1 className="text-3xl font-bold text-gray-900">Access Denied</h1>
        <p className="mt-4 text-lg text-gray-600">
          You don't have permission to access this page.
        </p>
        <p className="mt-2 text-gray-500">
          Please contact your administrator if you believe this is an error.
        </p>
        <div className="mt-8 flex items-center justify-center gap-4">
          <Link to="/dashboard">
            <Button variant="primary">
              <ArrowLeft className="w-4 h-4 mr-2" />
              Back to Dashboard
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}