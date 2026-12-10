/**
 * The public address search engines and share cards point at. Set
 * NEXT_PUBLIC_APP_URL to the real domain at launch (docs/OWNER_ACTIONS.md);
 * until then it falls back to the local dev address so builds never fail.
 */
export function siteUrl(): URL {
  const raw = process.env.NEXT_PUBLIC_APP_URL;
  try {
    return new URL(raw && /^https?:\/\//.test(raw) ? raw : 'http://localhost:3000');
  } catch {
    return new URL('http://localhost:3000');
  }
}

type Freq = 'weekly' | 'monthly' | 'yearly';

/** Public pages worth indexing, in the order a visitor would read them. */
export const PUBLIC_PAGES: ReadonlyArray<{ path: string; priority: number; changeFrequency: Freq }> = [
  { path: '/', priority: 1, changeFrequency: 'weekly' },
  { path: '/pricing', priority: 0.9, changeFrequency: 'monthly' },
  { path: '/about', priority: 0.6, changeFrequency: 'monthly' },
  { path: '/developers', priority: 0.5, changeFrequency: 'monthly' },
  { path: '/contact', priority: 0.5, changeFrequency: 'yearly' },
  { path: '/status', priority: 0.3, changeFrequency: 'weekly' },
  { path: '/privacy', priority: 0.3, changeFrequency: 'yearly' },
  { path: '/terms', priority: 0.3, changeFrequency: 'yearly' },
  { path: '/cookies', priority: 0.2, changeFrequency: 'yearly' },
  { path: '/refunds', priority: 0.2, changeFrequency: 'yearly' },
  { path: '/dmca', priority: 0.2, changeFrequency: 'yearly' },
];

/**
 * Signed-in, per-person or one-off pages: never indexed. /made-with-cue is the
 * referral landing (growth loops); it stays reachable, but its ?ref= links are
 * kept out of search so they are not crawled as copies of the home page.
 */
export const PRIVATE_PREFIXES = [
  '/dashboard', '/studio', '/editor', '/admin', '/api/', '/join', '/u/', '/watch', '/embed', '/review',
  '/oauth', '/verify', '/email-change', '/reset-password', '/forgot-password', '/team-invite',
  '/overlay', '/egress', '/export-layer', '/certificate', '/support', '/made-with-cue',
] as const;
