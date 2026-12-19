import { blockedReason, type LookupAll } from '../urlImport/ssrfGuard';

/**
 * Where the delay relay's ffmpeg may push (security review 2026-12-12,
 * SSRF). The relay runs on Cue's own servers, not behind the egress
 * worker's network policy, so a platform address is checked here before
 * every push and ffmpeg is never left to look a name up by itself:
 *
 * - rtmp: the name is resolved once, every address must be public, and
 *   ffmpeg is given the address (pinned) in the URL; the original name
 *   travels only as the RTMP tcUrl/app strings the platform reads, never
 *   resolved again. A name that resolves elsewhere later (DNS rebinding)
 *   cannot move the connection.
 * - rtmps: TLS needs the name for SNI and certificate checks, and ffmpeg
 *   cannot connect to a pinned address under another name. So rtmps goes
 *   only to the platforms' own ingest hosts below (their DNS is theirs, not
 *   the creator's), still checked public once. A custom rtmps address is
 *   refused for a delayed destination or a relayed backup (it still works
 *   without a delay: then LiveKit's egress worker pushes it, behind its own
 *   network rules).
 * - srt and anything else: refused (the relay sends FLV over RTMP only).
 *
 * `allowPrivate` is only for explicit development (NODE_ENV=development),
 * where the platform is a local media server.
 */

/** Platforms' RTMPS ingest hosts (OWNER-CONFIRM: re-check against each platform's docs before launch). */
export const RTMPS_INGEST_HOSTS: ReadonlyArray<RegExp> = [
  /^[ab]\.rtmps\.youtube\.com$/,
  /^([a-z0-9-]+\.)*contribute\.live-video\.net$/, // Twitch and Kick (Amazon IVS)
  /^([a-z0-9-]+\.)?ingest\.twitch\.tv$/,
  /^live-api-s\.facebook\.com$/,
  /^live-upload\.instagram\.com$/,
  /^([a-z0-9-]+\.)*pscp\.tv$/, // X (Periscope ingest)
];

/** One push target for ffmpeg: the URL it connects to and, when pinned, the RTMP names to send. */
export interface PinnedTarget { url: string; tcUrl?: string; app?: string; playpath?: string }

export type PinResult = { ok: true; target: PinnedTarget } | { ok: false; reason: string };

interface Parts { scheme: 'rtmp' | 'rtmps'; host: string; port: string; rest: string }

/** rtmp(s)://host[:port]/rest, read by hand: YouTube's backup address puts "?backup=1" inside the path. */
function parts(url: string): Parts | null {
  const m = /^(rtmps?):\/\/([^/@\s?#]+)(\/[^\s]*)$/i.exec(url.trim());
  if (!m) return null;
  const hostPort = m[2];
  const v6 = /^\[([0-9a-f:.]+)\](?::(\d{1,5}))?$/i.exec(hostPort);
  const plain = /^([^:[\]]+)(?::(\d{1,5}))?$/.exec(hostPort);
  const host = v6 ? v6[1] : plain ? plain[1] : '';
  const port = (v6 ? v6[2] : plain?.[2]) ?? '';
  if (!host) return null;
  return { scheme: m[1].toLowerCase() as 'rtmp' | 'rtmps', host: host.toLowerCase(), port, rest: m[3] };
}

const REFUSED = 'This destination cannot be relayed: its address points inside a private network or cannot be checked.';

/** Resolve once, check every address, and give ffmpeg the pinned address (rtmp) or a platform's own name (rtmps). */
export async function pinTarget(url: string, lookup: LookupAll, allowPrivate: boolean): Promise<PinResult> {
  const p = parts(url);
  if (!p) return { ok: false, reason: 'A delayed destination needs an rtmp or rtmps address.' };
  if (p.scheme === 'rtmps' && !RTMPS_INGEST_HOSTS.some((re) => re.test(p.host))) {
    return { ok: false, reason: 'A delayed destination on a custom rtmps server is not supported yet. Use its rtmp address, or set the delay to Off.' };
  }
  let found: Array<{ address: string; family: 4 | 6 }>;
  try { found = await lookup(p.host); } catch { return { ok: false, reason: REFUSED }; }
  if (!found.length) return { ok: false, reason: REFUSED };
  if (!allowPrivate && found.some((r) => blockedReason(r.address) !== null)) return { ok: false, reason: REFUSED };
  if (p.scheme === 'rtmps') return { ok: true, target: { url } };
  const pick = found.find((r) => r.family === 4) ?? found[0];
  const ip = pick.family === 6 ? `[${pick.address}]` : pick.address;
  const port = p.port ? `:${p.port}` : '';
  const cut = p.rest.lastIndexOf('/');
  const app = cut > 0 ? p.rest.slice(1, cut) : '';
  const playpath = p.rest.slice(cut + 1);
  return { ok: true, target: { url: `rtmp://${ip}${port}${p.rest}`, tcUrl: `rtmp://${p.host}${port}/${app}`, app, playpath } };
}
