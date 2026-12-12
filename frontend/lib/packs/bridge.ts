import type { Layer, Scene } from '@/lib/stage/scene';
import type { ShowState, MomentCue } from '@/lib/stage/show';
import type { AlertCue } from '@/lib/stage/alerts';
import type { Brand } from '@/lib/stage/brand';

/**
 * The one bridge between Cue and an imported pack's sandboxed frame
 * (docs/THEME_PACKS.md 5.2). Pure, checked by lib/packs/__checks__/bridge.check.mjs.
 *
 * Down (Cue to pack): `state` (show state, handles, palette) and `event`
 * (alert, moment, lower third), all text cleaned here first. Never a token,
 * a session or account id, a URL with a secret, or anyone's address.
 * Up (pack to Cue, through Cue's host page): only `ready`, `done`, `error`,
 * `perf`, plus the host's own `beat` and `fail`. A message counts only when it
 * comes from the host frame's window with the opaque origin "null" and
 * matches this schema exactly; anything else is dropped.
 */

/** The pack content origin (backend PACK_CONTENT_ORIGIN); empty in a production build without it, which keeps pack frames off. */
export const PACK_ORIGIN = (process.env.NEXT_PUBLIC_PACK_CONTENT_ORIGIN || (process.env.NODE_ENV === 'production' ? '' : 'http://127.0.0.1:5090')).replace(/\/+$/, '');

export const packHostUrl = (key: string, slot: string): string => `${PACK_ORIGIN}/h/${key}/${slot}`;
/** The custom HTML widget's host page (backend utils/customWidgetPage.ts): the same for everyone, the code arrives over the bridge. */
export const customHostUrl = (): string => `${PACK_ORIGIN}/ch`;
const PACK_SRC = /^@pack\/([0-9a-f]{32})\/([\w./-]+)$/;
/** `@pack/<key>/<file>` (a stinger, a fallback still) as an address on the pack origin. */
export function packFileUrl(src: string): string {
  const m = PACK_SRC.exec(src);
  return m && !m[2].split('/').includes('..') ? `${PACK_ORIGIN}/p/${m[1]}/${m[2]}` : '';
}

/** Viewer and host text for the pack: no control or direction characters, no angle brackets, one line, capped. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  return String(v).replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export type HostMessage =
  | { t: 'ready' } | { t: 'done'; id: string } | { t: 'error'; message: string }
  | { t: 'perf'; busy: number } | { t: 'beat'; lag: number } | { t: 'fail'; why: 'navigated' | 'flood' };

const num = (v: unknown, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : null);

/** A message from the host frame, or null. `fromHost`: the event's source is the host frame's window. */
export function readHostMessage(data: unknown, origin: string, fromHost: boolean): HostMessage | null {
  if (!fromHost || origin !== 'null' || !data || typeof data !== 'object' || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  if (d.cue !== 1 || typeof d.t !== 'string' || Object.keys(d).length > 3) return null;
  switch (d.t) {
    case 'ready': return { t: 'ready' };
    case 'done': return typeof d.id === 'string' && /^[\w-]{1,64}$/.test(d.id) ? { t: 'done', id: d.id } : null;
    case 'error': return typeof d.message === 'string' ? { t: 'error', message: cleanText(d.message, 300) } : null;
    case 'perf': { const busy = num(d.busy, 1000); return busy === null ? null : { t: 'perf', busy }; }
    case 'beat': { const lag = num(d.lag, 600000); return lag === null ? null : { t: 'beat', lag }; }
    case 'fail': return d.why === 'navigated' || d.why === 'flood' ? { t: 'fail', why: d.why } : null;
    default: return null;
  }
}

/** What a theme layer is fed: the live show, the playing alert, the fired moment and lower third. Local clock. */
export interface PackFeed {
  clean: boolean;
  countdown: { phase: string; endsAt: number | null; remainingMs: number; durationMs: number };
  goal: { on: boolean; label: string; current: number; target: number };
  ticker: { on: boolean; text: string };
  lowerThird: { id: string; title: string; subtitle: string; seconds: number } | null;
  moment: { id: string; text: string } | null;
  alert: { id: string; kind: string; name: string; amount: string; message: string } | null;
}

export function packFeed(show: ShowState | null, offset: number, moment: MomentCue | null, alert: AlertCue | null, now: number): PackFeed {
  const cd = show?.countdown;
  const lt = show?.lowerThird;
  const ev = alert?.event;
  return {
    clean: Boolean(show?.clean),
    countdown: { phase: cd?.phase ?? 'idle', endsAt: cd?.endsAt != null ? cd.endsAt - offset : null, remainingMs: cd?.remainingMs ?? 0, durationMs: cd?.durationMs ?? 0 },
    goal: { on: Boolean(show?.goal.on), label: cleanText(show?.goal.label, 60), current: show?.goal.current ?? 0, target: show?.goal.target ?? 1 },
    ticker: { on: Boolean(show?.ticker.on), text: cleanText(show?.ticker.text, 300) },
    lowerThird: lt && lt.on ? { id: cleanText(lt.id, 40).replace(/[^\w-]/g, ''), title: cleanText(lt.title, 80), subtitle: cleanText(lt.subtitle, 120), seconds: lt.seconds } : null,
    moment: moment && now < moment.until ? { id: cleanText(moment.id, 40).replace(/[^\w-]/g, ''), text: cleanText(moment.text, 60) } : null,
    alert: alert && ev ? { id: cleanText(alert.id, 40).replace(/[^\w-]/g, ''), kind: ev.kind, name: cleanText(ev.name, 40), amount: ev.amount != null ? cleanText(`${ev.amount}${ev.currency ? ` ${ev.currency}` : ''}`, 24) : '', message: cleanText(ev.message, 200) } : null,
  };
}

/** Cue's own fired graphics a pack slot draws itself (the theme contract's hooks), so they are not drawn twice. */
const PACK_DRAWS: Record<string, RegExp> = {
  startingSoon: /^show-countdown$/, live: /^show-(lt-|moment-|goal$)/, liveNoCam: /^show-(lt-|moment-|goal$)/,
};

/** The scene with the feed written into its theme layers (as one JSON prop) and duplicate show graphics removed. */
export function applyPackFeed(scene: Scene | null, feed: PackFeed): Scene | null {
  if (!scene || !scene.layers.some((l) => l.type === 'theme')) return scene;
  const slots = scene.layers.filter((l) => l.type === 'theme' && l.visible).map((l) => String(l.props.slot));
  const drawn = slots.map((s) => PACK_DRAWS[s]).filter(Boolean);
  const json = JSON.stringify(feed);
  const layers: Layer[] = scene.layers
    .filter((l) => !drawn.some((re) => re.test(l.id)))
    .map((l) => (l.type === 'theme' ? { ...l, props: { ...l.props, feed: json } } : l));
  return { ...scene, layers };
}

export function readFeed(raw: unknown): PackFeed | null {
  if (typeof raw !== 'string' || !raw) return null;
  try { return JSON.parse(raw) as PackFeed; } catch { return null; }
}

/** The `state` message: the feed plus the brand's handles and the chosen palette. */
export function bridgeState(feed: PackFeed | null, brand: Brand | undefined, palette: string): Record<string, unknown> {
  const handles = Object.entries(brand?.handles ?? {}).filter(([, v]) => typeof v === 'string' && v).slice(0, 8);
  const first = handles[0]?.[1];
  return {
    handle: first ? `@${cleanText(first, 40).replace(/^@/, '')}` : '', channelName: cleanText(brand?.name, 60),
    socials: handles.map(([platform, h]) => ({ platform, handle: `@${cleanText(h, 40).replace(/^@/, '')}` })),
    palette: /^[\w-]{1,40}$/.test(palette) ? palette : '',
    clean: Boolean(feed?.clean), countdown: feed?.countdown ?? null, goal: feed?.goal ?? null, ticker: feed?.ticker ?? null,
  };
}

/** Events in the feed the frame has not been sent yet, each once (by id). */
export function newEvents(feed: PackFeed | null, sent: Set<string>): Array<{ id: string; name: 'alert' | 'moment' | 'lowerThird'; payload: Record<string, unknown> }> {
  if (!feed) return [];
  const out: Array<{ id: string; name: 'alert' | 'moment' | 'lowerThird'; payload: Record<string, unknown> }> = [];
  if (feed.alert?.id && !sent.has(`a-${feed.alert.id}`)) out.push({ id: `a-${feed.alert.id}`, name: 'alert', payload: { kind: feed.alert.kind, name: feed.alert.name, amount: feed.alert.amount, message: feed.alert.message } });
  if (feed.moment?.id && !sent.has(`m-${feed.moment.id}`)) out.push({ id: `m-${feed.moment.id}`, name: 'moment', payload: { text: feed.moment.text } });
  if (feed.lowerThird?.id && !sent.has(`l-${feed.lowerThird.id}`)) out.push({ id: `l-${feed.lowerThird.id}`, name: 'lowerThird', payload: { title: feed.lowerThird.title, subtitle: feed.lowerThird.subtitle, duration: feed.lowerThird.seconds } });
  return out;
}

/** When to give up on a pack frame and show its still (docs/THEME_PACKS.md 5.2 "budget"). */
export const BUDGET = { readyMs: 5000, beatGapMs: 3000, busyMsPerSec: 450, lagMs: 400, strikes: 3 } as const;
