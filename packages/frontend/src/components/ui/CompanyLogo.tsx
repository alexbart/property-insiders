import { useState } from 'react';
import { twMerge } from 'tailwind-merge';

const logoUrl = 'https://res.cloudinary.com/dqumfdwvz/image/upload/v1795848824/propertyinsiders_mogp0s.jpg';

export function CompanyLogo({ className, decorative = false }: { className?: string; decorative?: boolean }) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <span role={decorative ? undefined : 'img'} aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : 'Property Insiders logo'}
      className={twMerge('inline-grid h-9 w-9 shrink-0 place-items-center rounded-md bg-teal-300 text-xs font-bold text-slate-950', className)}>
      PI
    </span>
  ) : (
    <img src={logoUrl} alt={decorative ? '' : 'Property Insiders logo'} referrerPolicy="no-referrer"
      onError={() => setFailed(true)} width={641} height={638}
      className={twMerge('h-9 w-9 shrink-0 rounded-md object-contain', className)} />
  );
}
