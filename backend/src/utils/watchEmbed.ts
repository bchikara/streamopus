/**
 * What the watch page shows while the show is live: a YouTube video embeds
 * (youtube-nocookie, no tracking cookies until played); any other https
 * address is a "Watch on <platform>" link. Pure.
 */

const PLATFORM_NAMES: Record<string, string> = {
  youtube: 'YouTube', twitch: 'Twitch', facebook: 'Facebook', linkedin: 'LinkedIn', kick: 'Kick', tiktok: 'TikTok', instagram: 'Instagram', rumble: 'Rumble', trovo: 'Trovo', dlive: 'DLive', x: 'X', custom: 'the host’s site',
};

export const platformName = (p: string): string => PLATFORM_NAMES[p] ?? 'the host’s site';

/** The 11-character video id of a YouTube watch, live, share, embed or shorts address. */
export function youtubeId(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.replace(/^www\.|^m\./, '');
  const ok = (id: string | null | undefined) => (id && /^[\w-]{11}$/.test(id) ? id : null);
  if (host === 'youtu.be') return ok(u.pathname.slice(1).split('/')[0]);
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null;
  if (u.pathname === '/watch') return ok(u.searchParams.get('v'));
  const m = /^\/(live|embed|shorts)\/([\w-]{11})(\/|$)/.exec(u.pathname);
  return m ? m[2] : null;
}

export function platformOfUrl(raw: string): string {
  let host = '';
  try { host = new URL(raw).hostname.replace(/^www\.|^m\./, ''); } catch { return 'custom'; }
  if (host === 'youtu.be' || host.endsWith('youtube.com')) return 'youtube';
  if (host.endsWith('twitch.tv')) return 'twitch';
  if (host.endsWith('facebook.com') || host === 'fb.watch') return 'facebook';
  if (host.endsWith('linkedin.com')) return 'linkedin';
  if (host.endsWith('kick.com')) return 'kick';
  if (host.endsWith('tiktok.com')) return 'tiktok';
  if (host.endsWith('instagram.com')) return 'instagram';
  if (host.endsWith('rumble.com')) return 'rumble';
  if (host.endsWith('trovo.live')) return 'trovo';
  if (host.endsWith('dlive.tv')) return 'dlive';
  if (host === 'x.com' || host.endsWith('twitter.com')) return 'x';
  return 'custom';
}

/** Only https addresses are kept; anything else is dropped. */
export function sanitizeWatchUrl(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) return '';
  try { const u = new URL(v.trim()); return u.protocol === 'https:' && v.length <= 500 ? u.toString() : ''; } catch { return ''; }
}

export interface LiveView { embedUrl?: string; linkUrl?: string; platform: string }

/** The host's watch address first; else only the platform the live setup streams to (no address known). */
export function liveView(watchUrl: string | undefined, setupPlatforms: string[]): LiveView | null {
  if (watchUrl) {
    const id = youtubeId(watchUrl);
    const platform = platformOfUrl(watchUrl);
    return id ? { embedUrl: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1`, linkUrl: watchUrl, platform: platformName('youtube') } : { linkUrl: watchUrl, platform: platformName(platform) };
  }
  const first = setupPlatforms.find((p) => p !== 'custom') ?? setupPlatforms[0];
  return first ? { platform: platformName(first) } : null;
}
