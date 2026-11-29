import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { ArrowLeft, Clock } from 'lucide-react';

interface ComingSoonPageProps {
  title: string;
  description: string;
  icon: React.ReactNode;
  permission?: string;
}

export function ComingSoonPage({ title, description, icon, permission }: ComingSoonPageProps): JSX.Element {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="text-center max-w-2xl">
        <div className="w-20 h-20 mx-auto mb-6 rounded-full bg-gray-100 flex items-center justify-center">
          {icon}
        </div>
        <h1 className="text-3xl font-bold text-gray-900">{title}</h1>
        <p className="mt-4 text-lg text-gray-600">{description}</p>
        <div className="mt-6 flex items-center justify-center gap-3 text-sm text-gray-500">
          <Clock className="w-4 h-4" />
          <span>This module is planned for a future milestone</span>
        </div>
        {permission && (
          <p className="mt-4 text-sm text-gray-500">
            Required permission: <code className="bg-gray-100 px-2 py-1 rounded">{permission}</code>
          </p>
        )}
        <div className="mt-8">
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