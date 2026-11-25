import type { SocialPlatform } from '@/lib/stage/handles';

/**
 * Small one-colour marks for the Social handles widget, drawn here as simple
 * shapes (a play button, a speech bubble, a camera outline, a note, a globe)
 * rather than the platforms' logo files. They take the text colour around
 * them (currentColor), so the brand kit colours them.
 */

const P = { fill: 'currentColor', fillRule: 'evenodd' as const, clipRule: 'evenodd' as const };
const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

const MARKS: Record<SocialPlatform, React.ReactNode> = {
  youtube: <path {...P} d="M6 5h12a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V9a4 4 0 0 1 4-4zM10 8.8v6.4l5.4-3.2z" />,
  twitch: <path {...P} d="M4.5 3H21v11.2L16.2 19h-3.7l-3 3H7v-3H4.5zM11 7.2v5h2v-5zM16 7.2v5h2v-5z" />,
  x: <><path fill="currentColor" d="M3.6 3.5h4.8l12 17h-4.8z" /><path {...S} strokeWidth={1.8} d="M19.6 3.5 5 20.5" /></>,
  instagram: <><rect {...S} x="3" y="3" width="18" height="18" rx="5" /><circle {...S} cx="12" cy="12" r="4" /><circle fill="currentColor" cx="17.3" cy="6.7" r="1.25" /></>,
  tiktok: <path fill="currentColor" d="M13.2 2.8h3.1a4.5 4.5 0 0 0 4.4 4.1v3.2a7.6 7.6 0 0 1-4.4-1.5v6.6a6.2 6.2 0 1 1-6.2-6.2c.3 0 .6 0 .9.1v3.3a3 3 0 1 0 2.2 2.8z" />,
  linkedin: <path {...P} d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 10v7.5h2.6V10zM8.3 5.9a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM11.6 10v7.5h2.6v-4c0-1.1.6-1.7 1.4-1.7s1.3.6 1.3 1.7v4h2.6v-4.6c0-2.3-1.3-3.2-2.9-3.2-1.1 0-1.9.5-2.4 1.2V10z" />,
  website: <><circle {...S} cx="12" cy="12" r="9" /><ellipse {...S} cx="12" cy="12" rx="3.8" ry="9" /><path {...S} d="M3.5 9h17M3.5 15h17" /></>,
};

export function SocialGlyph({ platform, size = '1em' }: { platform: SocialPlatform; size?: string }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" style={{ flexShrink: 0 }}>{MARKS[platform]}</svg>;
}
