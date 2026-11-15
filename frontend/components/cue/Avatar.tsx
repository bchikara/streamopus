'use client';

import { API_BASE_URL } from '@/lib/api-config';

/**
 * Cue Avatar — image with a lime-gradient initials fallback. Used for users,
 * guests, and stacked groups.
 */
const sizes = { xs: 'h-7 w-7 text-xs', sm: 'h-9 w-9 text-sm', md: 'h-11 w-11 text-base', lg: 'h-14 w-14 text-lg', xl: 'h-20 w-20 text-2xl' };

/** Photos uploaded to Cue are stored as /api/user/avatar/<file> on the API server. */
const photoUrl = (src: string) => (src.startsWith('/api/') ? `${API_BASE_URL}${src}` : src);

export function Avatar({
  name = '', src, size = 'md', className = '',
}: {
  name?: string;
  src?: string;
  size?: keyof typeof sizes;
  className?: string;
}) {
  const initials = name
    .split(' ')
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <span className={`relative inline-flex flex-shrink-0 overflow-hidden rounded-full ${sizes[size]} ${className}`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photoUrl(src)} alt={name} className="h-full w-full object-cover" />
      ) : (
        <span className="flex h-full w-full items-center justify-center bg-gradient-to-br from-cue-lime to-cue-lime-dim font-semibold text-cue-bg">
          {initials || '·'}
        </span>
      )}
    </span>
  );
}

/** Stacked, overlapping avatar group. */
export function AvatarGroup({ names, size = 'sm' }: { names: string[]; size?: keyof typeof sizes }) {
  return (
    <div className="flex -space-x-2">
      {names.map((n, i) => (
        <span key={i} className="rounded-full ring-2 ring-cue-bg">
          <Avatar name={n} size={size} />
        </span>
      ))}
    </div>
  );
}
