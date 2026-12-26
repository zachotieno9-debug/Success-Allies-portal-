import { useState } from 'react';

export type MemberAvatarSize = 'xs' | 'sm' | 'md' | 'lg';

const SIZE_CLASSES: Record<MemberAvatarSize, string> = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-xs',
  lg: 'w-12 h-12 text-sm',
};

export function isSafeAvatarSource(raw?: string): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  if (/^https:\/\/.+/i.test(trimmed)) return true;
  return /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed);
}

export function getMemberInitials(name?: string): string {
  const clean = (name || '').trim();
  if (!clean) return 'SA';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function MemberAvatar({
  src,
  name,
  size = 'sm',
  className = '',
}: {
  src?: string;
  name?: string;
  size?: MemberAvatarSize;
  className?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string>('');
  const trimmed = (src || '').trim();
  const valid = Boolean(trimmed && failedSrc !== trimmed && isSafeAvatarSource(trimmed));

  return (
    <span
      className={`inline-flex items-center justify-center rounded-full overflow-hidden shrink-0 border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#0E6B38]/12 dark:bg-[#0E6B38]/30 font-display font-bold text-[#0E6B38] dark:text-[#6EE7A0] select-none ${SIZE_CLASSES[size]} ${className}`}
      aria-hidden={valid ? undefined : true}
    >
      {valid ? (
        <img
          src={trimmed}
          alt={name ? `${name} avatar` : 'Member avatar'}
          onError={() => setFailedSrc(trimmed)}
          className="w-full h-full object-cover"
        />
      ) : (
        getMemberInitials(name)
      )}
    </span>
  );
}
