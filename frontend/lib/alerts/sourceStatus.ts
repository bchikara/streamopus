/**
 * Alert sources as the server sends them (backend services/alerts/sources/,
 * REST /api/alert-sources and socket `alerts:sources`), shape-checked, and
 * the words shown for them: one calm line per source in Settings, one line
 * for all of them in the studio's Alerts card. Red only for what the host
 * must fix (a refused token, a source that stopped). Pure.
 */

export const SOURCE_PLATFORMS = ['twitch', 'youtube', 'streamlabs', 'streamelements', 'kofi'] as const;
export type SourcePlatform = (typeof SOURCE_PLATFORMS)[number];

export const SOURCE_LABEL: Record<SourcePlatform, string> = {
  twitch: 'Twitch', youtube: 'YouTube', streamlabs: 'Streamlabs', streamelements: 'StreamElements', kofi: 'Ko-fi',
};

export type LiveState = 'not-set-up' | 'not-connected' | 'off' | 'idle' | 'connecting' | 'listening' | 'retrying' | 'paused-quota' | 'reconnect' | 'error';
const LIVE_STATES: readonly LiveState[] = ['not-set-up', 'not-connected', 'off', 'idle', 'connecting', 'listening', 'retrying', 'paused-quota', 'reconnect', 'error'];

export interface LiveStatus { state: LiveState; note?: string }

export interface SourceView {
  platform: SourcePlatform;
  label: string;
  setUp: boolean;
  connected: boolean;
  enabled: boolean;
  name?: string;
  status?: 'connected' | 'reconnect';
  lastError?: string;
  connectedAt?: string;
  webhookUrl?: string;
  live?: LiveStatus;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPlatform = (v: unknown): v is SourcePlatform => SOURCE_PLATFORMS.includes(v as SourcePlatform);
const text = (v: unknown, max = 300): string | undefined => (typeof v === 'string' && v ? v.slice(0, max) : undefined);

export function readLive(v: unknown): LiveStatus | undefined {
  if (!isObj(v) || !LIVE_STATES.includes(v.state as LiveState)) return undefined;
  return { state: v.state as LiveState, note: text(v.note) };
}

/** `sources` from GET /api/alert-sources, in the fixed platform order; junk rows dropped. */
export function readSources(raw: unknown): SourceView[] {
  const list = Array.isArray(raw) ? raw : [];
  const rows = list.filter(isObj).filter((r) => isPlatform(r.platform)).map((r): SourceView => ({
    platform: r.platform as SourcePlatform,
    label: SOURCE_LABEL[r.platform as SourcePlatform],
    setUp: r.setUp === true,
    connected: r.connected === true,
    enabled: r.enabled === true,
    name: text(r.name, 80),
    status: r.status === 'reconnect' ? 'reconnect' : r.status === 'connected' ? 'connected' : undefined,
    lastError: text(r.lastError),
    connectedAt: text(r.connectedAt, 40),
    webhookUrl: typeof r.webhookUrl === 'string' && /^https?:\/\//.test(r.webhookUrl) ? r.webhookUrl : undefined,
    live: readLive(r.live),
  }));
  return SOURCE_PLATFORMS.map((p) => rows.find((r) => r.platform === p)).filter((r): r is SourceView => Boolean(r));
}

/** Per-session live states from the socket or GET /api/sessions/:id/alerts. */
export function readLiveMap(raw: unknown): Partial<Record<SourcePlatform, LiveStatus>> {
  const out: Partial<Record<SourcePlatform, LiveStatus>> = {};
  if (!isObj(raw)) return out;
  for (const p of SOURCE_PLATFORMS) {
    const s = readLive(raw[p]);
    if (s) out[p] = s;
  }
  return out;
}

export type Tone = 'calm' | 'good' | 'fix';

const LIVE_WORDS: Record<LiveState, string> = {
  'not-set-up': 'Coming soon to Cue',
  'not-connected': 'Not connected',
  off: 'Off',
  idle: 'Waiting for your stream',
  connecting: 'Connecting',
  listening: 'Listening',
  retrying: 'Connection dropped, trying again',
  'paused-quota': 'Paused to save YouTube quota',
  reconnect: 'Reconnect needed',
  error: 'Stopped',
};

/** The one line under a source in Settings, and how loud it is. */
export function sourceLine(s: SourceView): { text: string; tone: Tone } {
  // lib/availability.ts 'soon' wording, inlined: this file runs bare under node's type stripping in its check.
  if (!s.setUp) return { text: `${s.label} alerts are coming soon to Cue.`, tone: 'calm' };
  if (!s.connected) return { text: 'Not connected', tone: 'calm' };
  if (s.status === 'reconnect') return { text: s.lastError || 'Cue lost access. Connect it again.', tone: 'fix' };
  if (!s.enabled) return { text: `${s.name ? `${s.name}. ` : ''}Off: no alerts from ${s.label}.`, tone: 'calm' };
  if (s.live) {
    const words = s.live.note || LIVE_WORDS[s.live.state];
    const tone: Tone = s.live.state === 'reconnect' || s.live.state === 'error' ? 'fix' : s.live.state === 'listening' ? 'good' : 'calm';
    return { text: words, tone };
  }
  return { text: `${s.name ? `${s.name}. ` : ''}Starts listening when you go live.`, tone: 'calm' };
}

/** The studio's one line: which sources are listening, and the first that needs a look. */
export function studioSourcesLine(live: Partial<Record<SourcePlatform, LiveStatus>>): { text: string; tone: Tone } | null {
  const entries = SOURCE_PLATFORMS.filter((p) => live[p]).map((p) => ({ p, s: live[p] as LiveStatus }));
  if (!entries.length) return null;
  const fix = entries.find((e) => e.s.state === 'reconnect' || e.s.state === 'error');
  if (fix) return { text: `${SOURCE_LABEL[fix.p]}: ${LIVE_WORDS[fix.s.state].toLowerCase()}. Fix it in Settings, Alert sources.`, tone: 'fix' };
  const listening = entries.filter((e) => e.s.state === 'listening').map((e) => SOURCE_LABEL[e.p]);
  const other = entries.find((e) => e.s.state !== 'listening');
  const head = listening.length ? `Listening: ${listening.join(', ')}` : 'Alert sources starting';
  return { text: other ? `${head}. ${SOURCE_LABEL[other.p]}: ${LIVE_WORDS[other.s.state].toLowerCase()}.` : `${head}.`, tone: listening.length ? 'good' : 'calm' };
}

/** What each pasted token is and where the host finds it. */
export const TOKEN_HELP: Partial<Record<SourcePlatform, { field: string; where: string }>> = {
  streamlabs: { field: 'Socket token', where: 'Streamlabs > Settings > API settings > API tokens > Your Socket API token' },
  streamelements: { field: 'JWT token', where: 'StreamElements > Account > Channels > Show secrets > JWT token' },
  kofi: { field: 'Verification token', where: 'Ko-fi > Settings > API > Webhooks > Advanced > Verification token' },
};

export const takesToken = (p: SourcePlatform): boolean => p === 'streamlabs' || p === 'streamelements' || p === 'kofi';
