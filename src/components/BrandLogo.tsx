import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_MAP = {
  sm: 'w-9 h-9',
  md: 'w-11 h-11',
  lg: 'w-20 h-20',
  xl: 'w-32 h-32',
};

const PIXEL_SIZE_MAP = {
  sm: 36,
  md: 44,
  lg: 80,
  xl: 128,
} as const;

export function BrandLogo({ size = 'md', className = '' }: BrandLogoProps) {
  const [failed, setFailed] = useState(false);
  const px = PIXEL_SIZE_MAP[size];

  if (failed) {
    return (
      <div
        className={`${SIZE_MAP[size]} rounded-full bg-[#0E6B38] border-2 border-[#C88A14] flex items-center justify-center text-[#F5C542] shrink-0 ${className}`}
        aria-label="Success Allies Logo"
      >
        <ShieldCheck className="w-1/2 h-1/2" />
      </div>
    );
  }

  return (
    <img
      src="/success-allies-logo.jpg"
      alt="Success Allies Official Logo"
      width={px}
      height={px}
      decoding="async"
      fetchPriority={size === 'lg' || size === 'xl' ? 'high' : 'auto'}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${SIZE_MAP[size]} rounded-full object-cover border border-[#DCE5DC] shrink-0 bg-white ${className}`}
    />
  );
}
