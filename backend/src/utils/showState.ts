import type { InteractAir } from './interactState';

/**
 * The live show state a session runs on air (StreamYard banners, vMix/OBS
 * title controls, the Streamlabs control panel): a fired lower third, the
 * countdown, the goal, the ticker and the clean-feed switch. It lives on the
 * Session, never in the setup, so running a show never edits the saved scene
 * design. Pure: the server clock comes in as `now`. Mirrored to the frontend
 * in lib/stage/show.ts.
 */

import { normalizeMedia, reduceMedia, type MediaAction, type MediaPlayback } from './mediaPlayback';
import type { ShowClock } from './showClock';

export type CountdownPhase = 'idle' | 'running' | 'paused';

export interface ShowCountdown {
  phase: CountdownPhase;
  /** Length of a fresh countdown, in ms. */
  durationMs: number;
  /** Server time it reaches zero (running only). */
  endsAt: number | null;
  /** Time left while paused. */
  remainingMs: number;
  /** Server time it last came on screen or left it (idle is off screen), for its in and out animation; 0 unknown. */
  at: number;
}

export interface ShowLowerThird {
  id: string;
  title: string;
  subtitle: string;
  /** 0 keeps it up until hidden. */
  seconds: number;
  /** Server time it hides itself; null while it stays up. */
  until: number | null;
  on: boolean;
  /** Server time it was fired and taken down by hand (animation timing); 0 / null unknown. */
  shownAt: number;
  hiddenAt: number | null;
}

/** A scene layer the Show panel put on or took off air, and when (server time). */
export interface ShowLayer { on: boolean; at: number }

export interface ShowState {
  rev: number;
  clean: boolean;
  countdown: ShowCountdown;
  goal: { on: boolean; label: string; current: number; target: number; at: number };
  ticker: { on: boolean; text: string; at: number };
  lowerThird: ShowLowerThird | null;
  /** The last moment fired, so the F key can fire it again. */
  lastMoment: string;
  /** The poll or question on stream (utils/interactState.ts airGraphic); filled in by the stage state, never stored on the session. */
  interact?: InteractAir | null;
  /** The whiteboard on stream, full or beside the people (services/whiteboardStore.ts boardAirOf); filled in by the stage state, never stored. */
  board?: { mode: 'full' | 'side' } | null;
  /** The stream chat message on stream (services/streamChat/chatAir.ts); filled in by the stage state, never stored on the session. */
  chat?: { id: string; platform: string; author: string; text: string; at: number } | null;
  /** Scene layers shown or hidden live from the Show panel, by layer id. */
  layers: Record<string, ShowLayer>;
  /**
   * The on-air scene and the server time it went on air. Not stored with the
   * show: filled from the session's `live` when the stage state is read, so
   * every renderer starts a scene's in animations from the same moment.
   */
  scene: { id: string; at: number };
  /** The clip playing into the show (utils/mediaPlayback.ts); null when none was ever played. */
  media: MediaPlayback | null;
  /** Each person's banner title (user id to title), set by the host, a producer or the person; the name comes from the call. */
  titles: Record<string, string>;
  /** When the show went live and the running take's clock (utils/showClock.ts); filled in by the stage state, never stored. */
  clock?: ShowClock | null;
}

export type ShowAction =
  | { type: 'clean'; on: boolean }
  | { type: 'lowerThird'; title?: string; subtitle?: string; seconds?: number }
  | { type: 'lowerThirdHide' }
  | { type: 'moment'; text?: string; seconds?: number }
  | { type: 'countdown'; op: 'start' | 'pause' | 'reset' | 'toggle'; minutes?: number }
  | { type: 'goal'; on?: boolean; label?: string; current?: number; target?: number; delta?: number }
  | { type: 'ticker'; on?: boolean; text?: string }
  | { type: 'layer'; id: string; on: boolean }
  /** A person's banner title; an empty title clears it. A guest may set only their own (controllers/showController.ts). */
  | { type: 'title'; userId: string; title: string }
  /** Only from POST /api/sessions/:id/playback (controllers/playbackController.ts), never from the Show panel's route. */
  | { type: 'media'; action: MediaAction };

/** A one-off cue sent to the room as a LiveKit data message (never replayed to late joiners). */
export interface ShowCue { kind: 'moment'; id: string; text: string; ms: number }

/** Longest out animation (3 s plus a 2 s delay, frontend lib/stage/motion.ts): how long a graphic taken off air keeps its text. */
export const OUT_GRACE_MS = 5000;

export const SHOW_LIMITS = {
  title: 80, subtitle: 120, moment: 60, ticker: 280, goalLabel: 60,
  lowerThirdMaxSeconds: 300, lowerThirdDefaultSeconds: 8,
  momentDefaultSeconds: 3, momentMaxSeconds: 15,
  countdownMaxMinutes: 600, countdownDefaultMinutes: 5,
  goalMax: 1_000_000_000,
  layers: 40,
  personTitle: 60, titles: 50,
} as const;

export const DEFAULT_SHOW: ShowState = {
  rev: 0,
  clean: false,
  countdown: { phase: 'idle', durationMs: SHOW_LIMITS.countdownDefaultMinutes * 60_000, endsAt: null, remainingMs: SHOW_LIMITS.countdownDefaultMinutes * 60_000, at: 0 },
  goal: { on: false, label: 'Goal', current: 0, target: 100, at: 0 },
  ticker: { on: false, text: '', at: 0 },
  lowerThird: null,
  lastMoment: '',
  layers: {},
  scene: { id: '', at: 0 },
  media: null,
  titles: {},
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
// Control characters would reach the stream as boxes; line breaks become spaces.
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const time = (v: unknown): number => Math.max(0, finite(v) ?? 0);
const LAYER_ID = /^[\w-]{1,40}$/;
const USER_ID = /^[\w-]{1,64}$/;

function normalizeTitles(raw: unknown): Record<string, string> {
  if (!isObj(raw)) return {};
  const out: Record<string, string> = {};
  for (const [id, v] of Object.entries(raw).slice(-SHOW_LIMITS.titles)) {
    const title = clean(v, SHOW_LIMITS.personTitle);
    if (USER_ID.test(id) && title) out[id] = title;
  }
  return out;
}

function normalizeLayers(raw: unknown): Record<string, ShowLayer> {
  if (!isObj(raw)) return {};
  const out: Record<string, ShowLayer> = {};
  for (const [id, v] of Object.entries(raw).slice(-SHOW_LIMITS.layers)) if (LAYER_ID.test(id) && isObj(v)) out[id] = { on: v.on === true, at: time(v.at) };
  return out;
}

function normalizeLowerThird(lt: Record<string, unknown> | null): ShowLowerThird | null {
  if (!lt || !clean(lt.title, SHOW_LIMITS.title)) return null;
  const hiddenAt = finite(lt.hiddenAt);
  return {
    id: clean(lt.id, 40) || 'lt', title: clean(lt.title, SHOW_LIMITS.title), subtitle: clean(lt.subtitle, SHOW_LIMITS.subtitle),
    seconds: clamp(Math.round(finite(lt.seconds) ?? 0), 0, SHOW_LIMITS.lowerThirdMaxSeconds), until: finite(lt.until), on: lt.on === true,
    shownAt: time(lt.shownAt), hiddenAt: hiddenAt !== null && hiddenAt > 0 ? hiddenAt : null,
  };
}

/** Reads whatever is stored on the session (older docs, partial writes) as a full state. */
export function normalizeShow(raw: unknown): ShowState {
  if (!isObj(raw)) return { ...DEFAULT_SHOW };
  const cd = isObj(raw.countdown) ? raw.countdown : {};
  const goal = isObj(raw.goal) ? raw.goal : {};
  const ticker = isObj(raw.ticker) ? raw.ticker : {};
  const lt = isObj(raw.lowerThird) ? raw.lowerThird : null;
  const phase: CountdownPhase = cd.phase === 'running' || cd.phase === 'paused' ? cd.phase : 'idle';
  const durationMs = clamp(finite(cd.durationMs) ?? DEFAULT_SHOW.countdown.durationMs, 1000, SHOW_LIMITS.countdownMaxMinutes * 60_000);
  const endsAt = finite(cd.endsAt);
  return {
    rev: Math.max(0, Math.floor(finite(raw.rev) ?? 0)),
    clean: raw.clean === true,
    countdown: phase === 'running' && endsAt === null
      ? { ...DEFAULT_SHOW.countdown, durationMs, remainingMs: durationMs }
      : { phase, durationMs, endsAt: phase === 'running' ? endsAt : null, remainingMs: clamp(finite(cd.remainingMs) ?? durationMs, 0, SHOW_LIMITS.countdownMaxMinutes * 60_000), at: time(cd.at) },
    goal: { on: goal.on === true, label: clean(goal.label, SHOW_LIMITS.goalLabel) || 'Goal', current: clamp(Math.round(finite(goal.current) ?? 0), 0, SHOW_LIMITS.goalMax), target: clamp(Math.round(finite(goal.target) ?? 100), 1, SHOW_LIMITS.goalMax), at: time(goal.at) },
    ticker: { on: ticker.on === true, text: clean(ticker.text, SHOW_LIMITS.ticker), at: time(ticker.at) },
    lowerThird: normalizeLowerThird(lt),
    lastMoment: clean(raw.lastMoment, SHOW_LIMITS.moment),
    layers: normalizeLayers(raw.layers),
    // Filled from the session when the stage state is read (services/stageState.ts), never from the stored show.
    scene: { id: '', at: 0 },
    media: normalizeMedia(raw.media),
    titles: normalizeTitles(raw.titles),
  };
}

type Parsed = { ok: true; action: ShowAction } | { ok: false; message: string };

const optText = (v: unknown, max: number): string | undefined => (v === undefined ? undefined : clean(v, max));
const optNum = (v: unknown): number | undefined | null => (v === undefined ? undefined : finite(v));

function parseGoal(b: Record<string, unknown>): Parsed {
  const nums = { current: optNum(b.current), target: optNum(b.target), delta: optNum(b.delta) };
  if (Object.values(nums).some((n) => n === null)) return { ok: false, message: 'Goal numbers must be numbers.' };
  if (b.on !== undefined && typeof b.on !== 'boolean') return { ok: false, message: 'Goal on must be true or false.' };
  return { ok: true, action: { type: 'goal', on: b.on as boolean | undefined, label: optText(b.label, SHOW_LIMITS.goalLabel), current: nums.current ?? undefined, target: nums.target ?? undefined, delta: nums.delta ?? undefined } };
}

/** Validates a request body into one action. Unknown fields are ignored. */
export function parseShowAction(body: unknown): Parsed {
  if (!isObj(body)) return { ok: false, message: 'Send one show action.' };
  switch (body.type) {
    case 'clean':
      return typeof body.on === 'boolean' ? { ok: true, action: { type: 'clean', on: body.on } } : { ok: false, message: 'Clean feed must be on or off.' };
    case 'lowerThird': {
      const seconds = optNum(body.seconds);
      if (seconds === null) return { ok: false, message: 'Seconds must be a number.' };
      return { ok: true, action: { type: 'lowerThird', title: optText(body.title, SHOW_LIMITS.title), subtitle: optText(body.subtitle, SHOW_LIMITS.subtitle), seconds } };
    }
    case 'lowerThirdHide':
      return { ok: true, action: { type: 'lowerThirdHide' } };
    case 'moment': {
      const seconds = optNum(body.seconds);
      if (seconds === null) return { ok: false, message: 'Seconds must be a number.' };
      return { ok: true, action: { type: 'moment', text: optText(body.text, SHOW_LIMITS.moment), seconds } };
    }
    case 'countdown': {
      const op = body.op;
      if (op !== 'start' && op !== 'pause' && op !== 'reset' && op !== 'toggle') return { ok: false, message: 'Countdown needs start, pause, reset or toggle.' };
      const minutes = optNum(body.minutes);
      if (minutes === null) return { ok: false, message: 'Minutes must be a number.' };
      return { ok: true, action: { type: 'countdown', op, minutes } };
    }
    case 'goal':
      return parseGoal(body);
    case 'layer':
      if (typeof body.id !== 'string' || !LAYER_ID.test(body.id) || typeof body.on !== 'boolean') return { ok: false, message: 'Pick a layer and on or off.' };
      return { ok: true, action: { type: 'layer', id: body.id, on: body.on } };
    case 'title':
      if (typeof body.userId !== 'string' || !USER_ID.test(body.userId) || typeof body.title !== 'string') return { ok: false, message: 'Pick a person and type their title.' };
      return { ok: true, action: { type: 'title', userId: body.userId, title: clean(body.title, SHOW_LIMITS.personTitle) } };
    case 'ticker':
      if (body.on !== undefined && typeof body.on !== 'boolean') return { ok: false, message: 'Ticker on must be true or false.' };
      return { ok: true, action: { type: 'ticker', on: body.on as boolean | undefined, text: optText(body.text, SHOW_LIMITS.ticker) } };
    default:
      return { ok: false, message: 'Unknown show action.' };
  }
}

/** Time left on the countdown at server time `now`, in ms. */
export function countdownLeft(cd: ShowCountdown, now: number): number {
  if (cd.phase === 'running' && cd.endsAt !== null) return Math.max(0, cd.endsAt - now);
  if (cd.phase === 'paused') return cd.remainingMs;
  return cd.durationMs;
}

function runCountdown(cd: ShowCountdown, op: 'start' | 'pause' | 'reset' | 'toggle', minutes: number | undefined, now: number): ShowCountdown {
  const durationMs = minutes !== undefined ? clamp(Math.round(minutes * 60_000), 1000, SHOW_LIMITS.countdownMaxMinutes * 60_000) : cd.durationMs;
  const action = op === 'toggle' ? (cd.phase === 'running' ? 'pause' : 'start') : op;
  if (action === 'reset') return { phase: 'idle', durationMs, endsAt: null, remainingMs: durationMs, at: cd.at };
  if (action === 'pause') {
    if (cd.phase !== 'running') return { ...cd, durationMs };
    return { phase: 'paused', durationMs, endsAt: null, remainingMs: countdownLeft(cd, now), at: cd.at };
  }
  if (cd.phase === 'running') return cd;
  // Resume keeps what was left; a fresh start (or one that ran out while paused) uses the full length.
  const left = cd.phase === 'paused' && cd.remainingMs > 0 && minutes === undefined ? cd.remainingMs : durationMs;
  return { phase: 'running', durationMs, endsAt: now + left, remainingMs: left, at: cd.at };
}

function runGoal(goal: ShowState['goal'], a: Extract<ShowAction, { type: 'goal' }>, now: number): ShowState['goal'] {
  const target = a.target !== undefined ? clamp(Math.round(a.target), 1, SHOW_LIMITS.goalMax) : goal.target;
  const base = a.current !== undefined ? a.current : goal.current;
  const current = clamp(Math.round(base + (a.delta ?? 0)), 0, SHOW_LIMITS.goalMax);
  const on = a.on ?? goal.on;
  return { on, label: a.label !== undefined ? a.label || 'Goal' : goal.label, current, target, at: on !== goal.on ? now : goal.at };
}

/** The countdown after an action, stamped when it comes on screen (leaves idle) or goes off (back to idle). */
function stampCountdown(prev: ShowCountdown, next: ShowCountdown, now: number): ShowCountdown {
  return { ...next, at: (prev.phase === 'idle') !== (next.phase === 'idle') ? now : prev.at };
}

/** A layer put on or off air; the oldest entries drop out past the limit. */
function runLayer(layers: Record<string, ShowLayer>, id: string, on: boolean, now: number): Record<string, ShowLayer> {
  const rest = Object.entries(layers).filter(([k]) => k !== id).slice(-(SHOW_LIMITS.layers - 1));
  return { ...Object.fromEntries(rest), [id]: { on, at: layers[id]?.on === on ? layers[id].at : now } };
}

/** A person's title set or cleared; the oldest entries drop out past the limit. */
function setTitle(titles: Record<string, string>, userId: string, title: string): Record<string, string> {
  const rest = Object.entries(titles).filter(([k]) => k !== userId).slice(-(SHOW_LIMITS.titles - 1));
  return { ...Object.fromEntries(rest), ...(title ? { [userId]: title } : {}) };
}

export type ShowResult = { ok: true; show: ShowState; cue: ShowCue | null } | { ok: false; message: string };

/**
 * Applies one action at server time `now`. `id` names a fired cue (the caller
 * passes something unique). The result's `rev` is one higher, so a writer can
 * refuse to overwrite a state that changed under it.
 */
export function reduceShow(prev: ShowState, action: ShowAction, now: number, id: string): ShowResult {
  const next: ShowState = { ...prev, rev: prev.rev + 1 };
  switch (action.type) {
    case 'clean':
      return { ok: true, show: { ...next, clean: action.on }, cue: null };
    case 'lowerThird': {
      const title = action.title ?? prev.lowerThird?.title ?? '';
      if (!title) return { ok: false, message: 'Type a name for the lower third first.' };
      const subtitle = action.subtitle ?? (action.title === undefined ? prev.lowerThird?.subtitle ?? '' : '');
      const seconds = clamp(Math.round(action.seconds ?? prev.lowerThird?.seconds ?? SHOW_LIMITS.lowerThirdDefaultSeconds), 0, SHOW_LIMITS.lowerThirdMaxSeconds);
      return { ok: true, show: { ...next, lowerThird: { id, title, subtitle, seconds, until: seconds > 0 ? now + seconds * 1000 : null, on: true, shownAt: now, hiddenAt: null } }, cue: null };
    }
    case 'lowerThirdHide': {
      const lt = prev.lowerThird;
      // Already gone by itself: keep the time it left, so its out animation is not played twice.
      const hiddenAt = lt ? (lt.on ? (lt.until !== null && lt.until <= now ? lt.until : now) : lt.hiddenAt) : null;
      return { ok: true, show: { ...next, lowerThird: lt ? { ...lt, on: false, until: null, hiddenAt } : null }, cue: null };
    }
    case 'moment': {
      const text = action.text || prev.lastMoment;
      if (!text) return { ok: false, message: 'Type a moment first.' };
      const seconds = clamp(action.seconds ?? SHOW_LIMITS.momentDefaultSeconds, 1, SHOW_LIMITS.momentMaxSeconds);
      return { ok: true, show: { ...next, lastMoment: text }, cue: { kind: 'moment', id, text, ms: Math.round(seconds * 1000) } };
    }
    case 'countdown':
      return { ok: true, show: { ...next, countdown: stampCountdown(prev.countdown, runCountdown(prev.countdown, action.op, action.minutes, now), now) }, cue: null };
    case 'goal':
      return { ok: true, show: { ...next, goal: runGoal(prev.goal, action, now) }, cue: null };
    case 'layer':
      return { ok: true, show: { ...next, layers: runLayer(prev.layers, action.id, action.on, now) }, cue: null };
    case 'ticker': {
      const text = action.text ?? prev.ticker.text;
      const on = action.on ?? prev.ticker.on;
      if (on && !text) return { ok: false, message: 'Type the ticker text first.' };
      return { ok: true, show: { ...next, ticker: { on, text, at: on !== prev.ticker.on ? now : prev.ticker.at } }, cue: null };
    }
    case 'title':
      return { ok: true, show: { ...next, titles: setTitle(prev.titles, action.userId, action.title) }, cue: null };
    case 'media': {
      const r = reduceMedia(prev.media, action.action, now);
      return r.ok ? { ok: true, show: { ...next, media: r.media }, cue: null } : r;
    }
  }
}

/**
 * A pack switch (Show panel Look card) takes the old pack's words off air
 * (studio roles audit #15): the ticker goes off and its text is cleared, the
 * lower third and the last moment are dropped. A theme switch in Streamlabs
 * swaps every widget's defaults; Cue clears instead of guessing new words, so
 * nothing in the old pack's voice stays on the new look. The countdown, goal,
 * clean feed, layers and clip carry on.
 */
export function afterPackSwitch(prev: ShowState, now: number): ShowState {
  return {
    ...prev,
    rev: prev.rev + 1,
    ticker: { on: false, text: '', at: prev.ticker.on ? now : prev.ticker.at },
    lowerThird: null,
    lastMoment: '',
  };
}

type SavedLayers = ReadonlyArray<{ layers?: ReadonlyArray<{ id: string; visible?: boolean }> }>;

/** Layer ids a scene save showed, hid or removed (any scene of the setup), comparing the scenes before and after. */
export function visibilityChanges(before: SavedLayers, after: SavedLayers): string[] {
  const now = new Map<string, boolean>();
  for (const s of after) for (const l of s.layers ?? []) now.set(l.id, l.visible !== false);
  const out = new Set<string>();
  for (const s of before) for (const l of s.layers ?? []) if (now.get(l.id) !== (l.visible !== false)) out.add(l.id);
  return [...out];
}

/**
 * A saved scene edit is the newest word on whether a layer shows: the Show
 * panel's on/off switch for each layer the edit showed, hid or removed is
 * dropped, so the stage draws the scene as saved (OBS has one eye per source,
 * StreamYard one switch per overlay; two switches must never disagree, owner
 * bug 2026-12-18: a logo hidden in the editor stayed on air because the Show
 * panel had switched it on). Null when nothing changes.
 */
export function afterSceneEdit(prev: ShowState, ids: readonly string[]): ShowState | null {
  const drop = ids.filter((id) => prev.layers[id] !== undefined);
  if (!drop.length) return null;
  return { ...prev, rev: prev.rev + 1, layers: Object.fromEntries(Object.entries(prev.layers).filter(([id]) => !drop.includes(id))) };
}

/** Is the lower third on screen at server time `now`? */
export function lowerThirdVisible(show: ShowState, now: number): boolean {
  const lt = show.lowerThird;
  return Boolean(lt && lt.on && (lt.until === null || now < lt.until));
}

export type ShowRole = 'host' | 'producer' | 'guest' | null;

/** The host and producers run the show; guests and strangers cannot. */
export const canRunShow = (role: ShowRole): boolean => role === 'host' || role === 'producer';
/** Anyone in the session may read it (the studio preview draws it). */
export const canReadShow = (role: ShowRole): boolean => role !== null;
