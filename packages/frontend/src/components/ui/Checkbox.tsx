import type { InputHTMLAttributes } from 'react';
import { forwardRef } from 'react';
import { twMerge } from 'tailwind-merge';

interface CheckboxProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
  ({ className, label, disabled, checked, ...props }, ref) => {
    return (
      <label className={twMerge('flex items-center gap-2 cursor-pointer', disabled && 'opacity-50 cursor-not-allowed')}>
        <input
          ref={ref}
          type="checkbox"
          className={twMerge(
            'h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500',
            'transition-colors duration-150',
            disabled && 'cursor-not-allowed',
            className
          )}
          disabled={disabled}
          checked={checked}
          {...props}
        />
        {label && <span className="text-sm text-gray-700">{label}</span>}
      </label>
    );
  }
);

Checkbox.displayName = 'Checkbox';
