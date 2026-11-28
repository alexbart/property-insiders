import type { HTMLAttributes} from 'react';
import { forwardRef } from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

interface SpinnerProps extends HTMLAttributes<HTMLDivElement> {
  size?: 'sm' | 'md' | 'lg';
  color?: 'primary' | 'white' | 'gray';
}

export const Spinner = forwardRef<HTMLDivElement, SpinnerProps>(
  ({ className, size = 'md', color = 'primary', ...props }, ref) => {
    const sizes = {
      sm: 'w-4 h-4 border-2',
      md: 'w-8 h-8 border-3',
      lg: 'w-12 h-12 border-4',
    };

    const colors = {
      primary: 'border-primary-500 border-t-transparent',
      white: 'border-white border-t-transparent',
      gray: 'border-gray-500 border-t-transparent',
    };

    return (
      <div
        ref={ref}
        className={twMerge(
          'inline-block animate-spin rounded-full',
          sizes[size],
          colors[color],
          className
        )}
        role="status"
        aria-label="Loading"
        {...props}
      >
        <span className="sr-only">Loading...</span>
      </div>
    );
  }
);

Spinner.displayName = 'Spinner';

export interface SpinnerOverlayProps extends HTMLAttributes<HTMLDivElement> {
  message?: string;
}

export const SpinnerOverlay = forwardRef<HTMLDivElement, SpinnerOverlayProps>(
  ({ className, message, ...props }, ref) => (
    <div
      ref={ref}
      className={clsx(
        'fixed inset-0 z-50 flex flex-col items-center justify-center bg-white/80 backdrop-blur-sm',
        className
      )}
      {...props}
    >
      <Spinner size="lg" />
      {message && <p className="mt-4 text-gray-600 text-sm">{message}</p>}
    </div>
  )
);

SpinnerOverlay.displayName = 'SpinnerOverlay';