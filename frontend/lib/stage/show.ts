import { heardOnly, type Layer, type Scene } from './scene';
import { applyMedia, readMedia, type MediaPlayback } from './playback';

/**
 * The live show on top of the on-air scene (StreamYard banners, vMix/OBS
 * title controls, Restream's overlays): the server keeps the state on the
 * session (backend utils/showState.ts, mirrored here) and every renderer (the
 * stream page, the studio's program view) turns scene + show into the scene
 * it draws. The saved scene is never changed: show values are applied to a
 * copy and fired graphics are extra layers with `show-` ids.
 */

export type CountdownPhase = 'idle' | 'running' | 'paused';
export interface ShowState {
  rev: number;
  clean: boolean;
  countdown: { phase: CountdownPhase; durationMs: number; endsAt: number | null; remainingMs: number };
  goal: { on: boolean; label: string; current: number; target: number };
  ticker: { on: boolean; text: string };
  lowerThird: { id: string; title: string; subtitle: string; seconds: number; until: number | null; on: boolean } | null;
  lastMoment: string;
  /** The clip playing into the show (lib/stage/playback.ts). */
  media?: MediaPlayback | null;
}

/** A fired moment as this client holds it: `until` is on the local clock (it arrived as a data message). */
export interface MomentCue { id: string; text: string; until: number }

export const SHOW_TOPIC = 'show';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The show from room metadata or the stage state; the server already cleaned it, so this only checks the shape. */
export function readShow(raw: unknown): ShowState | null {
  if (!isObj(raw) || !isObj(raw.countdown) || !isObj(raw.goal) || !isObj(raw.ticker)) return null;
  return raw as unknown as ShowState;
}

/** A data message on the `show` topic, received at local time `now`. */
export function readCue(payload: Uint8Array, now: number): MomentCue | null {
  try {
    const m = JSON.parse(new TextDecoder().decode(payload)) as unknown;
    if (!isObj(m) || m.kind !== 'moment' || typeof m.text !== 'string' || typeof m.id !== 'string') return null;
    const ms = typeof m.ms === 'number' && Number.isFinite(m.ms) ? Math.min(15_000, Math.max(500, m.ms)) : 3000;
    return { id: m.id, text: m.text.slice(0, 60), until: now + ms };
  } catch { return null; }
}

/** Server clock minus this clock, from a server time stamp read just now. */
export const clockOffset = (serverNow: unknown, localNow: number): number => (typeof serverNow === 'number' && Number.isFinite(serverNow) ? serverNow - localNow : 0);

/** Time left on the countdown at server time `serverNow`, in ms. */
export function countdownLeft(cd: ShowState['countdown'], serverNow: number): number {
  if (cd.phase === 'running' && cd.endsAt !== null) return Math.max(0, cd.endsAt - serverNow);
  if (cd.phase === 'paused') return cd.remainingMs;
  return cd.durationMs;
}

export function lowerThirdVisible(show: ShowState, serverNow: number): boolean {
  const lt = show.lowerThird;
  return Boolean(lt && lt.on && (lt.until === null || serverNow < lt.until));
}

const covers = (l: Layer) => l.x <= 0.5 && l.y <= 0.5 && l.x + l.w >= 99.5 && l.y + l.h >= 99.5;

/**
 * Hidden by Clean feed: graphics on top of the show (widgets, text, web
 * overlays, and pictures or shapes that do not fill the canvas). People,
 * cameras, screens, sound and full-frame backgrounds stay.
 */
export function isOverlay(l: Layer): boolean {
  if (l.type === 'widget' || l.type === 'text' || l.type === 'web') return true;
  if (l.type === 'image' || l.type === 'slideshow' || l.type === 'color') return !covers(l);
  if (l.type === 'video') return !heardOnly(l) && !covers(l);
  return false;
}

const SHOW_LOOK = { color: '#ffffff', accent: '@accent', background: '#0A0A0Acc', size: 3, speed: 40, html: '', hour12: false, tz: 'UTC', title: '', subtitle: '', text: '', until: 0, current: 0, target: 100 };

function showLayer(id: string, kind: string, at: Pick<Layer, 'x' | 'y' | 'w' | 'h'>, props: Layer['props']): Layer {
  return { id, type: 'widget', name: kind, ...at, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: true, props: { ...SHOW_LOOK, kind, ...props } };
}

/** Live values for the scene's own countdown, goal and ticker widgets. */
function liveProps(show: ShowState, offset: number): Partial<Record<string, Layer['props']>> {
  const cd = show.countdown;
  return {
    countdown: cd.phase === 'running' && cd.endsAt !== null ? { until: cd.endsAt - offset, paused: -1 } : cd.phase === 'paused' ? { until: 1, paused: cd.remainingMs } : undefined,
    goal: show.goal.on ? { title: show.goal.label, current: show.goal.current, target: show.goal.target } : undefined,
    ticker: show.ticker.on ? { text: show.ticker.text } : undefined,
  };
}

function overrideScene(scene: Scene, live: Partial<Record<string, Layer['props']>>, clean: boolean): Scene {
  const layers = scene.layers.map((l) => {
    const over = l.type === 'widget' ? live[String(l.props.kind)] : undefined;
    const next = over ? { ...l, props: { ...l.props, ...over } } : l;
    return clean && next.visible && isOverlay(next) ? { ...next, visible: false } : next;
  });
  return { ...scene, layers, ...(scene.nested ? { nested: scene.nested.map((n) => overrideScene(n, live, clean)) } : {}) };
}

const hasKind = (scene: Scene, kind: string) => scene.layers.some((l) => l.type === 'widget' && l.visible && l.props.kind === kind);

/** Fired and live graphics the scene has no place for: drawn in default spots on top. */
function extraLayers(scene: Scene, show: ShowState, live: Partial<Record<string, Layer['props']>>, serverNow: number, moment: MomentCue | null, now: number): Layer[] {
  const out: Layer[] = [];
  if (live.countdown && !hasKind(scene, 'countdown')) out.push(showLayer('show-countdown', 'countdown', { x: 38, y: 4, w: 24, h: 13 }, { ...live.countdown, size: 4 }));
  if (live.goal && !hasKind(scene, 'goal')) out.push(showLayer('show-goal', 'goal', { x: 68, y: 4, w: 28, h: 11 }, { ...live.goal, size: 2.4 }));
  if (live.ticker && !hasKind(scene, 'ticker')) out.push(showLayer('show-ticker', 'ticker', { x: 0, y: 93, w: 100, h: 7 }, { ...live.ticker, size: 2.2 }));
  const lt = show.lowerThird;
  if (lt && lowerThirdVisible(show, serverNow)) out.push(showLayer(`show-lt-${lt.id}`, 'lowerThird', { x: 4, y: 74, w: 42, h: 13 }, { title: lt.title, subtitle: lt.subtitle, size: 2.6, enter: true }));
  if (moment && now < moment.until) out.push(showLayer(`show-moment-${moment.id}`, 'moment', { x: 10, y: 34, w: 80, h: 32 }, { text: moment.text, size: 7, enter: true }));
  return out;
}

const NO_SHOW: ShowState = { rev: 0, clean: false, countdown: { phase: 'idle', durationMs: 0, endsAt: null, remainingMs: 0 }, goal: { on: false, label: '', current: 0, target: 1 }, ticker: { on: false, text: '' }, lowerThird: null, lastMoment: '' };

/**
 * The scene as it goes out with the show applied. `now` is this client's
 * clock; `offset` is server minus local (0 on the stream renderer, which runs
 * on synced servers). Clean feed hides every overlay, fired ones included.
 */
export function applyShow(scene: Scene, show: ShowState | null, opts: { now: number; offset: number; moment: MomentCue | null }): Scene {
  const drawn = showGraphics(scene, show, opts);
  return applyMedia(drawn, readMedia(show?.media), opts.offset) ?? drawn;
}

function showGraphics(scene: Scene, show: ShowState | null, opts: { now: number; offset: number; moment: MomentCue | null }): Scene {
  if (!show && !opts.moment) return scene;
  const state = show ?? NO_SHOW;
  const live = liveProps(state, opts.offset);
  const base = overrideScene(scene, live, state.clean);
  if (state.clean) return base;
  const extra = extraLayers(scene, state, live, opts.now + opts.offset, opts.moment, opts.now);
  return extra.length ? { ...base, layers: [...base.layers, ...extra] } : base;
}

/** The next local time something fired disappears, so a renderer can redraw then; null when nothing is pending. */
export function nextChange(show: ShowState | null, offset: number, moment: MomentCue | null, now: number): number | null {
  const times = [moment?.until, show?.lowerThird?.on && show.lowerThird.until !== null ? show.lowerThird.until - offset : undefined].filter((t): t is number => typeof t === 'number' && t > now);
  return times.length ? Math.min(...times) : null;
}
