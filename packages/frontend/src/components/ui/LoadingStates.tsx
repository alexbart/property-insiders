import { Spinner } from '@/components/ui/Spinner';
import { twMerge } from 'tailwind-merge';

interface LoadingScreenProps {
  message?: string;
  className?: string;
}

export function LoadingScreen({ message = 'Loading...', className }: LoadingScreenProps): JSX.Element {
  return (
    <div className={twMerge('min-h-screen flex items-center justify-center bg-gray-50', className)}>
      <div className="flex flex-col items-center gap-4">
        <Spinner size="lg" />
        <p className="text-gray-600 text-sm">{message}</p>
      </div>
    </div>
  );
}

interface LoadingOverlayProps {
  isVisible: boolean;
  message?: string;
  className?: string;
}

export function LoadingOverlay({ isVisible, message, className }: LoadingOverlayProps): JSX.Element | null {
  if (!isVisible) return null;

  return (
    <div className={twMerge('fixed inset-0 z-50 flex items-center justify-center bg-white/80 backdrop-blur-sm', className)}>
      <div className="bg-white rounded-lg shadow-lg p-6 flex flex-col items-center gap-4 min-w-[200px]">
        <Spinner size="lg" />
        {message && <p className="text-gray-600 text-sm">{message}</p>}
      </div>
    </div>
  );
}

interface SkeletonProps {
  className?: string;
  variant?: 'text' | 'circular' | 'rectangular';
  width?: string;
  height?: string;
}

export function Skeleton({ className, variant = 'text', width = '100%', height = '1rem' }: SkeletonProps): JSX.Element {
  const baseClasses = 'animate-pulse bg-gray-200 rounded';
  
  const variantClasses = {
    text: 'h-4',
    circular: 'rounded-full',
    rectangular: '',
  };

  return (
    <div
      className={twMerge(baseClasses, variantClasses[variant], className)}
      style={{ width, height }}
      aria-hidden="true"
    />
  );
}

interface SkeletonCardProps {
  className?: string;
}

export function SkeletonCard({ className }: SkeletonCardProps): JSX.Element {
  return (
    <div className={twMerge('bg-white rounded-lg border border-gray-200 p-6 space-y-4', className)}>
      <div className="flex items-center gap-4">
        <Skeleton variant="circular" width="48px" height="48px" />
        <div className="space-y-2">
          <Skeleton variant="text" width="40%" />
          <Skeleton variant="text" width="30%" />
        </div>
      </div>
      <Skeleton variant="rectangular" height="16px" width="60%" />
      <Skeleton variant="rectangular" height="16px" width="80%" />
      <Skeleton variant="rectangular" height="16px" width="40%" />
    </div>
  );
}

interface SkeletonTableProps {
  rows?: number;
  columns?: number;
  className?: string;
}

export function SkeletonTable({ rows = 5, columns = 4, className }: SkeletonTableProps): JSX.Element {
  return (
    <div className={twMerge('bg-white rounded-lg border border-gray-200 overflow-hidden', className)}>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200">
              {Array.from({ length: columns }).map((_, i) => (
                <th key={i} className="px-6 py-3 text-left">
                  <Skeleton variant="text" width="80%" height="16px" />
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {Array.from({ length: rows }).map((_, rowIndex) => (
              <tr key={rowIndex}>
                {Array.from({ length: columns }).map((_, colIndex) => (
                  <td key={colIndex} className="px-6 py-4">
                    <Skeleton variant="text" width="80%" height="16px" />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}