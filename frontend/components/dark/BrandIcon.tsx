'use client';

import {
  siYoutube,
  siTwitch,
  siX,
  siInstagram,
  siTiktok,
  siSpotify,
  type SimpleIcon,
} from 'simple-icons';

/**
 * BrandIcon — third-party platform logos, rendered MONOCHROME on the dark page.
 *
 * Logos come from Simple Icons (CC0) as official single-path SVGs. We render them
 * with `fill="currentColor"` (NOT each brand's hex) so they inherit the surrounding
 * text color — the conventional, trademark-conservative treatment for a footer /
 * platform row on a dark UI. Color is opt-in via the `brandColor` prop only where a
 * brand's official color genuinely helps (rarely needed here).
 *
 * viewBox is fixed 0 0 24 24 to match Lucide's geometry so brand + UI icons align.
 *
 * NOTE: LinkedIn was removed from Simple Icons at the brand's request, so it ships
 * as a local single-path fallback below (same 24×24 geometry, monochrome).
 */

const siLinkedin: SimpleIcon = {
  title: 'LinkedIn',
  slug: 'linkedin',
  hex: '0A66C2',
  path: 'M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z',
} as SimpleIcon;

const ICONS = {
  youtube: siYoutube,
  twitch: siTwitch,
  x: siX,
  linkedin: siLinkedin,
  instagram: siInstagram,
  tiktok: siTiktok,
  spotify: siSpotify,
} satisfies Record<string, SimpleIcon>;

export type BrandName = keyof typeof ICONS;

export function BrandIcon({
  name,
  size = 18,
  brandColor = false,
  className = '',
}: {
  name: BrandName;
  size?: number;
  /** Use the brand's official hex instead of currentColor. Off by default. */
  brandColor?: boolean;
  className?: string;
}) {
  const icon = ICONS[name];
  return (
    <svg
      role="img"
      aria-label={icon.title}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={brandColor ? `#${icon.hex}` : 'currentColor'}
      className={className}
    >
      <path d={icon.path} />
    </svg>
  );
}
