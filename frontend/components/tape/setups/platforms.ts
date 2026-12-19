/**
 * Stream platforms a setup can send to: names, where each one shows the
 * stream key, its ingest address, and the most it takes (bitrate, lines of
 * resolution), so the setup editor can say so when the setup sends more.
 * Pure (no imports), so __checks__/platform-limits.check.mjs runs it in Node.
 *
 * Ingest and limits are from each platform's help pages as of 2026; the ones
 * marked OWNER-CONFIRM below were not verified against a live account.
 */

export const PLATFORMS = ['youtube', 'twitch', 'facebook', 'linkedin', 'kick', 'tiktok', 'instagram', 'rumble', 'trovo', 'dlive', 'x', 'custom'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_NAME: Record<Platform, string> = {
  youtube: 'YouTube', twitch: 'Twitch', facebook: 'Facebook', linkedin: 'LinkedIn', kick: 'Kick', tiktok: 'TikTok', instagram: 'Instagram',
  rumble: 'Rumble', trovo: 'Trovo', dlive: 'DLive', x: 'X', custom: 'Custom RTMP',
};

/** Where each platform shows your stream key, so nobody has to search for it. */
export const KEY_HELP: Record<Platform, string> = {
  youtube: 'YouTube Studio → Create → Go live → Stream. Copy the stream key.',
  twitch: 'Twitch Creator Dashboard → Settings → Stream → Primary stream key.',
  facebook: 'Facebook Live Producer → Streaming software → Stream key.',
  linkedin: 'LinkedIn event → Stream with external tool. Copy both the stream URL and key.',
  kick: 'Kick Dashboard → Settings → Stream URL & Key. Copy both.',
  tiktok: 'TikTok LIVE Studio or Live Center → Stream key. Copy both URL and key.',
  instagram: 'Instagram Live Producer gives a URL and key per stream. Copy both.',
  // OWNER-CONFIRM: menu path from Rumble's help pages; Rumble gives a URL and key per live stream.
  rumble: 'Rumble → Go Live → Create a live stream → Streaming software. Copy both the server URL and stream key.',
  // OWNER-CONFIRM: menu path from Trovo's help pages.
  trovo: 'Trovo Creator Studio → Stream settings → Stream key. The server URL is filled in; check it matches.',
  // OWNER-CONFIRM: menu path from DLive's help pages.
  dlive: 'DLive → Go Live (dashboard) → Stream key. The server URL is filled in; check it matches.',
  // OWNER-CONFIRM: X Media Studio > Producer > Sources gives an RTMP URL and key per source.
  x: 'X Media Studio → Producer → Sources → Create source. Copy both the RTMP URL and stream key.',
  custom: 'Paste the RTMP URL and stream key your service gives you.',
};

/** Platforms whose stream URL never changes; Cue fills it in and it cannot be edited. */
export const FIXED_URL: Partial<Record<Platform, string>> = {
  youtube: 'rtmp://a.rtmp.youtube.com/live2',
  twitch: 'rtmp://live.twitch.tv/app',
  facebook: 'rtmps://live-api-s.facebook.com:443/rtmp/',
};

/**
 * A usual stream URL, filled in but editable: the platform documents one
 * address, but it is not verified enough to lock it.
 */
export const SUGGESTED_URL: Partial<Record<Platform, string>> = {
  // OWNER-CONFIRM: Trovo's documented push server.
  trovo: 'rtmp://livepush.trovo.live/live/',
  // OWNER-CONFIRM: DLive's documented ingest.
  dlive: 'rtmp://stream.dlive.tv/live',
};

/** The URL a newly picked platform starts with. */
export const startUrl = (p: Platform): string => FIXED_URL[p] ?? SUGGESTED_URL[p] ?? '';

/** The most a platform takes: video bitrate in kbps, and lines (the short side: 1080 for 1920x1080 and 1080x1920). */
export interface PlatformLimit { maxKbps: number; maxLines: number }

export const PLATFORM_LIMITS: Partial<Record<Platform, PlatformLimit>> = {
  youtube: { maxKbps: 51_000, maxLines: 2160 },
  twitch: { maxKbps: 6000, maxLines: 1080 },
  // OWNER-CONFIRM: Facebook's live guide lists up to 9 Mbps at 1080p.
  facebook: { maxKbps: 9000, maxLines: 1080 },
  linkedin: { maxKbps: 6000, maxLines: 1080 },
  kick: { maxKbps: 8000, maxLines: 1080 },
  // OWNER-CONFIRM: TikTok LIVE does not publish a hard ceiling; 6 Mbps at 1080p is its studio's top preset.
  tiktok: { maxKbps: 6000, maxLines: 1080 },
  // OWNER-CONFIRM: Instagram Live Producer, assumed like Facebook's vertical live (1080x1920, 6 Mbps).
  instagram: { maxKbps: 6000, maxLines: 1080 },
  // OWNER-CONFIRM: Rumble documents up to 1080p; the bitrate ceiling is an estimate.
  rumble: { maxKbps: 8000, maxLines: 1080 },
  // OWNER-CONFIRM: Trovo recommends up to 1080p at 6 Mbps for most channels.
  trovo: { maxKbps: 6000, maxLines: 1080 },
  // OWNER-CONFIRM: DLive recommends up to 1080p at 6 Mbps.
  dlive: { maxKbps: 6000, maxLines: 1080 },
  // OWNER-CONFIRM: X Media Studio Producer takes up to 1080p at 9 Mbps.
  x: { maxKbps: 9000, maxLines: 1080 },
};

export type Canvas = 'landscape' | 'portrait' | 'square';
export type Quality = '720p' | '1080p';
export interface StreamOutput { width: number; height: number; kbps: number }

/**
 * What a destination is sent: the 16:9 stream at the setup's quality, or the
 * vertical or square version (1080 wide at 4.5 Mbps, backend livekitController CANVAS).
 */
export function outputOf(quality: Quality, format: Canvas): StreamOutput {
  if (format === 'portrait') return { width: 1080, height: 1920, kbps: 4500 };
  if (format === 'square') return { width: 1080, height: 1080, kbps: 4500 };
  return quality === '720p' ? { width: 1280, height: 720, kbps: 3000 } : { width: 1920, height: 1080, kbps: 4500 };
}

const kbps = (n: number) => `${n.toLocaleString('en-US')} kbps`;

/** "Takes up to 1080p at 6,000 kbps." Null for custom RTMP. */
export function limitText(p: Platform): string | null {
  const l = PLATFORM_LIMITS[p];
  return l ? `${PLATFORM_NAME[p]} takes up to ${l.maxLines}p at ${kbps(l.maxKbps)}.` : null;
}

/** One calm line when this destination would be sent more than the platform takes; null when it fits. */
export function limitWarning(p: Platform, out: StreamOutput): string | null {
  const l = PLATFORM_LIMITS[p];
  if (!l) return null;
  const lines = Math.min(out.width, out.height);
  const over: string[] = [];
  if (lines > l.maxLines) over.push(`${lines}p (it takes up to ${l.maxLines}p)`);
  if (out.kbps > l.maxKbps) over.push(`${kbps(out.kbps)} (it takes up to ${kbps(l.maxKbps)})`);
  if (!over.length) return null;
  return `This setup sends ${PLATFORM_NAME[p]} ${over.join(' and ')}. It may refuse the stream or lower its quality.`;
}

/** TikTok and Instagram take vertical video; everyone else starts landscape. */
export const defaultFormat = (p: string): 'landscape' | 'portrait' => (p === 'tiktok' || p === 'instagram' ? 'portrait' : 'landscape');
