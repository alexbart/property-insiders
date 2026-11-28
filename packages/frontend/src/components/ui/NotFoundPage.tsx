import { Link } from 'react-router-dom';
import { Button } from './Button';
import { Home, RotateCcw } from 'lucide-react';

export function NotFoundPage(): JSX.Element {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="text-center">
        <h1 className="text-9xl font-bold text-gray-100">404</h1>
        <h2 className="mt-4 text-3xl font-semibold text-gray-900">Page Not Found</h2>
        <p className="mt-2 text-lg text-gray-600 max-w-md mx-auto">
          Sorry, we couldn't find the page you're looking for. It might have been moved or doesn't exist.
        </p>
        <div className="mt-8 flex items-center justify-center gap-4">
          <Link to="/health">
            <Button variant="primary">
              <Home className="w-4 h-4 mr-2" />
              Go to Health
            </Button>
          </Link>
          <Button variant="outline" onClick={() => window.history.back()}>
            <RotateCcw className="w-4 h-4 mr-2" />
            Go Back
          </Button>
        </div>
      </div>
    </div>
  );
}