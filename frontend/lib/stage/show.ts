import { heardOnly, type Layer, type Scene } from './scene';
import { interactLayers, readAir } from './interactAir';
import { chatLayers } from './chatAir';
import { applyBoard } from './boardAir';
import { OUT_GRACE_MS, SHOW_MOTION, motionProps, readMotion, type Motion } from './motion';
import { applyMedia, readMedia, type MediaPlayback } from './playback';
import { TIMED_KINDS, clockProps, readShowClock } from './showClock';

/**
 * The live show on top of the on-air scene (StreamYard banners, vMix/OBS
 * title controls, Restream's overlays): the server keeps the state on the
 * session (backend utils/showState.ts, mirrored here) and every renderer (the
 * stream page, the studio's program view) turns scene + show into the scene
 * it draws. The saved scene is never changed: show values are applied to a
 * copy and fired graphics are extra layers with `show-` ids.
 */

export type CountdownPhase = 'idle' | 'running' | 'paused';
/**
 * `at`, `shownAt`, `hiddenAt`: server times a graphic came on or went off, for
 * its in and out animation (lib/stage/motion.ts); absent or 0 on older states.
 * `layers`: scene layers the Show panel put on or off air. `scene`: the on-air
 * scene and when it went on air, so a scene's own graphics animate in together.
 */
export interface ShowState {
  rev: number;
  clean: boolean;
  countdown: { phase: CountdownPhase; durationMs: number; endsAt: number | null; remainingMs: number; at?: number };
  goal: { on: boolean; label: string; current: number; target: number; at?: number };
  ticker: { on: boolean; text: string; at?: number };
  lowerThird: { id: string; title: string; subtitle: string; seconds: number; until: number | null; on: boolean; shownAt?: number; hiddenAt?: number | null } | null;
  lastMoment: string;
  /** The poll or question on stream (lib/stage/interactAir.ts), added by the server's stage state. */
  interact?: unknown;
  /** The whiteboard on stream, full or beside the people (lib/stage/boardAir.ts), added by the server's stage state. */
  board?: unknown;
  /** The viewer comment on stream (lib/stage/chatAir.ts), added by the server's stage state. */
  chat?: unknown;
  layers?: Record<string, { on: boolean; at: number }>;
  scene?: { id: string; at: number };
  /** The clip playing into the show (lib/stage/playback.ts). */
  media?: MediaPlayback | null;
  /** Each person's banner title by user id (crew copy only; backend utils/showState.ts). */
  titles?: Record<string, string>;
  /** When the show went live and the running take's clock (lib/stage/showClock.ts), server time; added by the server's stage state. */
  clock?: unknown;
}

/** A fired moment as this client holds it: `at` (arrived) and `until` are on the local clock (it came as a data message). */
export interface MomentCue { id: string; text: string; until: number; at?: number }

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
    return { id: m.id, text: m.text.slice(0, 60), until: now + ms, at: now };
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
  if (l.type === 'widget' || l.type === 'text' || l.type === 'web' || l.type === 'alerts') return true;
  if (l.type === 'image' || l.type === 'slideshow' || l.type === 'color') return !covers(l);
  if (l.type === 'video') return !heardOnly(l) && !covers(l);
  return false;
}

const SHOW_LOOK = { color: '#ffffff', accent: '@accent', background: '#0A0A0Acc', size: 3, speed: 40, html: '', hour12: false, tz: 'UTC', title: '', subtitle: '', text: '', until: 0, current: 0, target: 100 };

function showLayer(id: string, kind: string, at: Pick<Layer, 'x' | 'y' | 'w' | 'h'>, props: Layer['props']): Layer {
  return { id, type: 'widget', name: kind, ...at, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: true, props: { ...SHOW_LOOK, kind, ...props } };
}

/**
 * Live values for the scene's own countdown, goal and ticker widgets. A running
 * countdown's end stays in server time: the widget reads the show clock
 * (lib/stage/showClock.ts), like the clock and the timer.
 */
function liveProps(show: ShowState): Partial<Record<string, Layer['props']>> {
  const cd = show.countdown;
  return {
    countdown: cd.phase === 'running' && cd.endsAt !== null ? { until: cd.endsAt, paused: -1 } : cd.phase === 'paused' ? { until: 1, paused: cd.remainingMs } : undefined,
    goal: show.goal.on ? { title: show.goal.label, current: show.goal.current, target: show.goal.target } : undefined,
    ticker: show.ticker.on ? { text: show.ticker.text } : undefined,
  };
}

// The 3D source reads the show clock too: its turntable is anchored in server time (lib/stage/liveSources.ts).
const CLOCKED: readonly string[] = [...TIMED_KINDS, 'model'];
const isTimed = (l: Layer) => l.type === 'widget' && CLOCKED.includes(String(l.props.kind));

/** `timed`: the show clock's props (lib/stage/showClock.ts clockProps) for every countdown, clock and timer. */
function overrideScene(scene: Scene, live: Partial<Record<string, Layer['props']>>, clean: boolean, timed: Layer['props']): Scene {
  const layers = scene.layers.map((l) => {
    const over = l.type === 'widget' ? live[String(l.props.kind)] : undefined;
    const clockOver = isTimed(l) ? timed : undefined;
    const next = over || clockOver ? { ...l, props: { ...l.props, ...clockOver, ...over } } : l;
    return clean && next.visible && isOverlay(next) ? { ...next, visible: false } : next;
  });
  return { ...scene, layers, ...(scene.nested ? { nested: scene.nested.map((n) => overrideScene(n, live, clean, timed)) } : {}) };
}

const hasKind = (scene: Scene, kind: string) => scene.layers.some((l) => l.type === 'widget' && l.visible && l.props.kind === kind);

/** A server time on this clock, or null when unknown. */
const local = (serverAt: number | null | undefined, offset: number): number | null => (typeof serverAt === 'number' && serverAt > 0 ? serverAt - offset : null);
/** Props that time a graphic's animation: its style plus when it came on and goes off (local clock). */
function timed(m: Motion, shownAt: number | null, hiddenAt: number | null): Layer['props'] {
  return { ...motionProps(m), ...(shownAt !== null ? { motionShownAt: shownAt } : {}), ...(hiddenAt !== null ? { motionHiddenAt: hiddenAt } : {}) };
}
/** Taken off at local time `at` and maybe still playing its out animation at `now`. */
const leaving = (at: number | null, now: number): at is number => at !== null && now < at + OUT_GRACE_MS;

/** The scene's own lower third look, when it sets an animation; else the default slide. */
function lowerThirdMotion(scene: Scene): Motion {
  const own = scene.layers.find((l) => l.type === 'widget' && l.props.kind === 'lowerThird' && readMotion(l.props));
  return (own && readMotion(own.props)) || SHOW_MOTION.lowerThird;
}

/** Countdown, goal and ticker drawn by the show (the scene has none of its own), while on or while leaving. */
function liveExtras(scene: Scene, show: ShowState, live: Partial<Record<string, Layer['props']>>, offset: number, now: number): Layer[] {
  const clock = clockProps(readShowClock(show.clock), offset);
  const out: Layer[] = [];
  const cd = show.countdown, cdAt = local(cd.at, offset);
  const cdProps = live.countdown ?? (cd.phase === 'idle' && leaving(cdAt, now) ? { until: 1, paused: cd.durationMs } : null);
  if (cdProps && !hasKind(scene, 'countdown')) out.push(showLayer('show-countdown', 'countdown', { x: 38, y: 4, w: 24, h: 13 }, { ...clock, ...cdProps, size: 4, ...timed(SHOW_MOTION.countdown, live.countdown ? cdAt : null, live.countdown ? null : cdAt) }));
  const gAt = local(show.goal.at, offset);
  if ((show.goal.on || leaving(gAt, now)) && !hasKind(scene, 'goal')) {
    out.push(showLayer('show-goal', 'goal', { x: 68, y: 4, w: 28, h: 11 }, { title: show.goal.label, current: show.goal.current, target: show.goal.target, size: 2.4, ...timed(SHOW_MOTION.goal, show.goal.on ? gAt : null, show.goal.on ? null : gAt) }));
  }
  const tAt = local(show.ticker.at, offset);
  if ((show.ticker.on || leaving(tAt, now)) && show.ticker.text && !hasKind(scene, 'ticker')) {
    out.push(showLayer('show-ticker', 'ticker', { x: 0, y: 93, w: 100, h: 7 }, { text: show.ticker.text, size: 2.2, ...timed(SHOW_MOTION.ticker, show.ticker.on ? tAt : null, show.ticker.on ? null : tAt) }));
  }
  return out;
}

/** The fired lower third, from coming on until its out animation is over (an auto-hide plays out at its `until`). */
function lowerThirdLayer(scene: Scene, show: ShowState, offset: number, now: number): Layer | null {
  const lt = show.lowerThird;
  if (!lt) return null;
  const hiddenAt = lt.on ? local(lt.until, offset) : local(lt.hiddenAt, offset);
  if (!lt.on && hiddenAt === null) return null;
  if (hiddenAt !== null && now >= hiddenAt + OUT_GRACE_MS) return null;
  return showLayer(`show-lt-${lt.id}`, 'lowerThird', { x: 4, y: 74, w: 42, h: 13 }, { title: lt.title, subtitle: lt.subtitle, size: 2.6, ...timed(lowerThirdMotion(scene), local(lt.shownAt, offset), hiddenAt) });
}

/** Fired and live graphics the scene has no place for: drawn in default spots on top. */
function extraLayers(scene: Scene, show: ShowState, live: Partial<Record<string, Layer['props']>>, offset: number, moment: MomentCue | null, now: number): Layer[] {
  const out = liveExtras(scene, show, live, offset, now);
  const lt = lowerThirdLayer(scene, show, offset, now);
  if (lt) out.push(lt);
  out.push(...interactLayers(show.interact, lt !== null));
  out.push(...chatLayers(show.chat, { lowerThird: lt !== null, question: readAir(show.interact)?.kind === 'question' }));
  if (moment && now < moment.until + OUT_GRACE_MS) out.push(showLayer(`show-moment-${moment.id}`, 'moment', { x: 10, y: 34, w: 80, h: 32 }, { text: moment.text, size: 7, ...timed(SHOW_MOTION.moment, moment.at ?? null, moment.until) }));
  return out;
}

/** One scene layer with its animation times (see timeLayers). */
function timeLayer(l: Layer, o: { on: boolean; at: number } | undefined, sceneAt: number | null, offset: number, now: number): Layer {
  const m = readMotion(l.props);
  if (!o) return m && sceneAt !== null && l.visible ? { ...l, props: { ...l.props, motionShownAt: sceneAt } } : l;
  const at = local(o.at, offset);
  if (o.on) {
    const from = Math.max(at ?? 0, sceneAt ?? 0);
    return { ...l, visible: true, props: m && from > 0 ? { ...l.props, motionShownAt: from } : l.props };
  }
  if (!m || !leaving(at, now)) return l.visible ? { ...l, visible: false } : l;
  return { ...l, visible: true, props: { ...l.props, ...(sceneAt !== null ? { motionShownAt: sceneAt } : {}), motionHiddenAt: at } };
}

/**
 * Scene layers with their animation times: a layer with an animation comes in
 * when the scene went on air, and the Show panel's on/off switch for a layer
 * shows it (in from then) or hides it (plays out, then gone).
 */
function timeLayers(scene: Scene, show: ShowState, offset: number, now: number): Scene {
  const sceneAt = show.scene && show.scene.id === scene.id ? local(show.scene.at, offset) : null;
  const toggles = show.layers ?? {};
  if (sceneAt === null && Object.keys(toggles).length === 0) return scene;
  return { ...scene, layers: scene.layers.map((l) => timeLayer(l, toggles[l.id], sceneAt, offset, now)) };
}

const NO_SHOW: ShowState = { rev: 0, clean: false, countdown: { phase: 'idle', durationMs: 0, endsAt: null, remainingMs: 0 }, goal: { on: false, label: '', current: 0, target: 1 }, ticker: { on: false, text: '' }, lowerThird: null, lastMoment: '' };

/**
 * The scene as it goes out with the show applied. `now` is this client's
 * clock; `offset` is server minus local (0 on the stream renderer, which runs
 * on synced servers). Clean feed hides every overlay, fired ones included.
 * Every graphic carries when it came on and goes off on this clock, so each
 * renderer draws the same animation frame at the same moment.
 */
export function applyShow(scene: Scene, show: ShowState | null, opts: { now: number; offset: number; moment: MomentCue | null }): Scene {
  // The whiteboard is content, not an overlay: it stays on in clean feed, under the show's graphics.
  const drawn = showGraphics(applyBoard(scene, show?.board), show, opts);
  return applyMedia(drawn, readMedia(show?.media), opts.offset) ?? drawn;
}

function showGraphics(scene: Scene, show: ShowState | null, opts: { now: number; offset: number; moment: MomentCue | null }): Scene {
  if (!show && !opts.moment) return scene;
  const state = show ?? NO_SHOW;
  const live = liveProps(state);
  const base = overrideScene(scene, live, state.clean, clockProps(readShowClock(state.clock), opts.offset));
  if (state.clean) return base;
  const withTimes = timeLayers(base, state, opts.offset, opts.now);
  const extra = extraLayers(scene, state, live, opts.offset, opts.moment, opts.now);
  return extra.length ? { ...withTimes, layers: [...withTimes.layers, ...extra] } : withTimes;
}

/**
 * The next local time something the show put up leaves the scene for good
 * (its out animation over), so a renderer can redraw then; null when nothing
 * is pending. The animation itself is drawn frame by frame by the renderer.
 */
export function nextChange(show: ShowState | null, offset: number, moment: MomentCue | null, now: number): number | null {
  const lt = show?.lowerThird;
  const offAt = (on: boolean | undefined, at: number | undefined) => (on ? null : local(at, offset));
  const ends = [
    moment?.until,
    lt ? (lt.on ? local(lt.until, offset) : local(lt.hiddenAt, offset)) : null,
    offAt(show?.goal.on, show?.goal.at), offAt(show?.ticker.on, show?.ticker.at),
    show?.countdown.phase === 'idle' ? local(show.countdown.at, offset) : null,
    ...Object.values(show?.layers ?? {}).map((o) => offAt(o.on, o.at)),
  ].filter((t): t is number => typeof t === 'number').map((t) => t + OUT_GRACE_MS).filter((t) => t > now);
  return ends.length ? Math.min(...ends) : null;
}
