import type { Layer, Scene } from './sceneSchema';

/**
 * Live state of the studio's code and 3D sources (tracker live-presentation-misc).
 * The scene keeps each source's starting look (utils/sceneSchema.ts); what the
 * presenter types or turns during the show lives on the Session by layer id
 * (`Session.liveSources`), like the slide position (`Session.slides`), and is
 * written into the on-air scene when the stage state is read
 * (services/stageState.ts), so the studio, guests' "What viewers see", the
 * stream renderer and the program recording all draw the same thing.
 *
 * Follow-the-presenter pattern (VS Code Live Share "follow", Figma spotlight):
 * one person drives, everyone else shows exactly that view. Auto-rotate is
 * anchored in server time (yaw at `spinAt`), so every renderer turns in step
 * without a message per frame. Pure: the server clock comes in as `now`.
 * Mirrored by frontend lib/stage/liveSources.ts.
 */

export const CODE_LANGS = ['plain', 'javascript', 'typescript', 'python', 'go', 'rust', 'java', 'c', 'cpp', 'csharp', 'ruby', 'php', 'swift', 'kotlin', 'bash', 'sql', 'html', 'css', 'json', 'yaml', 'markdown'] as const;
export type CodeLang = (typeof CODE_LANGS)[number];
export const CODE_THEMES = ['dark', 'light'] as const;
export type CodeTheme = (typeof CODE_THEMES)[number];

export const LIVE_LIMITS = {
  codeChars: 8000, codeLines: 400, linesSpec: 80, entries: 20,
  sizeMin: 0.8, sizeMax: 4, zoomMin: 0.25, zoomMax: 4, pitchMax: 85,
} as const;
/** Auto-rotate speed, degrees per second (model-viewer's default turntable is about 30). */
export const SPIN_DEG_PER_S = 24;

export interface CodeLive { kind: 'code'; text: string; lang: CodeLang; theme: CodeTheme; size: number; lines: string; at: number }
export interface ModelLive { kind: 'model'; yaw: number; pitch: number; zoom: number; spin: boolean; spinAt: number; at: number }
export type LiveSource = CodeLive | ModelLive;
export type LiveSources = Record<string, LiveSource>;

export type LivePatch =
  | { kind: 'code'; text?: string; lang?: CodeLang; theme?: CodeTheme; size?: number; lines?: string }
  | { kind: 'model'; yaw?: number; pitch?: number; zoom?: number; spin?: boolean; reset?: boolean };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const oneOf = <T extends string>(v: unknown, xs: readonly T[]): T | null => (xs.includes(v as T) ? (v as T) : null);
export const LAYER_ID = /^[\w-]{1,40}$/;
/** "3", "3-5", "3-5,9": the lines to point at, 1-based. */
const LINES = /^\d{1,4}(-\d{1,4})?(,\d{1,4}(-\d{1,4})?)*$/;

/**
 * Code as typed, made safe to draw: Windows line ends folded, control
 * characters other than tab and line break dropped, capped in characters and
 * lines. Tabs stay (the renderer sets their width).
 */
export function cleanCode(v: unknown): string {
  if (typeof v !== 'string') return '';
  const text = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, LIVE_LIMITS.codeChars);
  return text.split('\n').slice(0, LIVE_LIMITS.codeLines).join('\n');
}

/** A line spec without spaces, or '' when it does not read as one. */
export function cleanLines(v: unknown): string {
  if (typeof v !== 'string') return '';
  const s = v.replace(/\s+/g, '').slice(0, LIVE_LIMITS.linesSpec);
  return LINES.test(s) ? s : '';
}

/** The 1-based line numbers a spec names (ranges either way round), at most `max`. */
export function linesOf(spec: string, max = LIVE_LIMITS.codeLines): number[] {
  if (!LINES.test(spec)) return [];
  const out = new Set<number>();
  for (const part of spec.split(',')) {
    const [a, b] = part.split('-').map(Number);
    const lo = Math.max(1, Math.min(a, b ?? a)), hi = Math.min(max, Math.max(a, b ?? a));
    for (let i = lo; i <= hi; i++) out.add(i);
  }
  return [...out].sort((x, y) => x - y);
}

/** Degrees folded into [0, 360). */
export const wrapDeg = (d: number): number => ((d % 360) + 360) % 360;

/** Where an auto-rotating model faces at server time `now`. */
export function yawAt(m: Pick<ModelLive, 'yaw' | 'spin' | 'spinAt'>, now: number): number {
  return m.spin && m.spinAt > 0 ? wrapDeg(m.yaw + (SPIN_DEG_PER_S * Math.max(0, now - m.spinAt)) / 1000) : wrapDeg(m.yaw);
}

type Parsed = { ok: true; patch: LivePatch } | { ok: false; message: string };

function parseCode(b: Record<string, unknown>): Parsed {
  const patch: LivePatch = { kind: 'code' };
  if (b.text !== undefined) { if (typeof b.text !== 'string') return { ok: false, message: 'Code must be text.' }; patch.text = cleanCode(b.text); }
  if (b.lang !== undefined) { const l = oneOf(b.lang, CODE_LANGS); if (!l) return { ok: false, message: 'Pick a language from the list.' }; patch.lang = l; }
  if (b.theme !== undefined) { const t = oneOf(b.theme, CODE_THEMES); if (!t) return { ok: false, message: 'Pick dark or light.' }; patch.theme = t; }
  if (b.size !== undefined) { const n = finite(b.size); if (n === null) return { ok: false, message: 'Text size must be a number.' }; patch.size = clamp(n, LIVE_LIMITS.sizeMin, LIVE_LIMITS.sizeMax); }
  if (b.lines !== undefined) {
    if (typeof b.lines !== 'string') return { ok: false, message: 'Lines look like 3 or 3-5, 9.' };
    const lines = cleanLines(b.lines);
    if (b.lines.trim() && !lines) return { ok: false, message: 'Lines look like 3 or 3-5, 9.' };
    patch.lines = lines;
  }
  return { ok: true, patch };
}

function parseModel(b: Record<string, unknown>): Parsed {
  const patch: LivePatch = { kind: 'model' };
  for (const k of ['yaw', 'pitch', 'zoom'] as const) {
    if (b[k] === undefined) continue;
    const n = finite(b[k]);
    if (n === null) return { ok: false, message: 'The view must be numbers.' };
    patch[k] = k === 'yaw' ? wrapDeg(n) : k === 'pitch' ? clamp(n, -LIVE_LIMITS.pitchMax, LIVE_LIMITS.pitchMax) : clamp(n, LIVE_LIMITS.zoomMin, LIVE_LIMITS.zoomMax);
  }
  if (b.spin !== undefined) { if (typeof b.spin !== 'boolean') return { ok: false, message: 'Auto-rotate is on or off.' }; patch.spin = b.spin; }
  if (b.reset === true) patch.reset = true;
  return { ok: true, patch };
}

/** One change from the studio (socket source:set), checked. Unknown fields are ignored. */
export function parseLivePatch(body: unknown): Parsed {
  if (!isObj(body)) return { ok: false, message: 'Send one change.' };
  if (body.kind === 'code') return parseCode(body);
  if (body.kind === 'model') return parseModel(body);
  return { ok: false, message: 'Unknown source.' };
}

/** What a layer starts as, from the saved scene, before anyone changes it live. */
export function startOf(layer: Layer): LiveSource | null {
  if (layer.type !== 'widget') return null;
  const p = layer.props;
  if (p.kind === 'code') {
    return { kind: 'code', text: cleanCode(p.code), lang: oneOf(p.lang, CODE_LANGS) ?? 'javascript', theme: oneOf(p.theme, CODE_THEMES) ?? 'dark', size: clamp(finite(p.size) ?? 1.6, LIVE_LIMITS.sizeMin, LIVE_LIMITS.sizeMax), lines: cleanLines(p.lines), at: 0 };
  }
  if (p.kind === 'model') {
    return { kind: 'model', yaw: wrapDeg(finite(p.yaw) ?? 30), pitch: clamp(finite(p.pitch) ?? 15, -LIVE_LIMITS.pitchMax, LIVE_LIMITS.pitchMax), zoom: clamp(finite(p.zoom) ?? 1, LIVE_LIMITS.zoomMin, LIVE_LIMITS.zoomMax), spin: p.spin === true, spinAt: 0, at: 0 };
  }
  return null;
}

/**
 * The entry after one change at server time `now`. A turn while spinning
 * re-anchors the spin at the new angle, so it carries on from where the
 * presenter let go (model-viewer resumes its turntable the same way).
 * Reset goes back to the scene's own view.
 */
export function applyLivePatch(prev: LiveSource, patch: LivePatch, now: number, start: LiveSource): LiveSource | null {
  if (prev.kind !== patch.kind) return null;
  if (prev.kind === 'code' && patch.kind === 'code') {
    const { kind: _k, ...rest } = patch;
    return { ...prev, ...rest, at: now };
  }
  if (prev.kind === 'model' && patch.kind === 'model' && start.kind === 'model') {
    const base = patch.reset ? { ...start, spin: prev.spin } : prev;
    const turned = patch.yaw !== undefined;
    const spin = patch.spin ?? base.spin;
    // Where it faces right now, so switching the spin or zooming never jumps the picture.
    const yaw = turned ? (patch.yaw as number) : patch.reset ? start.yaw : yawAt(base, now);
    return { kind: 'model', yaw, pitch: patch.pitch ?? base.pitch, zoom: patch.zoom ?? base.zoom, spin, spinAt: spin ? now : 0, at: now };
  }
  return null;
}

/** Reads what is stored on the session (older docs, partial writes): only well-formed entries survive. */
export function normalizeLiveSources(raw: unknown): LiveSources {
  if (!isObj(raw)) return {};
  const out: LiveSources = {};
  for (const [id, v] of Object.entries(raw).slice(-LIVE_LIMITS.entries)) {
    if (!LAYER_ID.test(id) || !isObj(v)) continue;
    const at = Math.max(0, finite(v.at) ?? 0);
    if (v.kind === 'code') {
      out[id] = { kind: 'code', text: cleanCode(v.text), lang: oneOf(v.lang, CODE_LANGS) ?? 'plain', theme: oneOf(v.theme, CODE_THEMES) ?? 'dark', size: clamp(finite(v.size) ?? 1.6, LIVE_LIMITS.sizeMin, LIVE_LIMITS.sizeMax), lines: cleanLines(v.lines), at };
    } else if (v.kind === 'model') {
      out[id] = { kind: 'model', yaw: wrapDeg(finite(v.yaw) ?? 0), pitch: clamp(finite(v.pitch) ?? 0, -LIVE_LIMITS.pitchMax, LIVE_LIMITS.pitchMax), zoom: clamp(finite(v.zoom) ?? 1, LIVE_LIMITS.zoomMin, LIVE_LIMITS.zoomMax), spin: v.spin === true, spinAt: Math.max(0, finite(v.spinAt) ?? 0), at };
    }
  }
  return out;
}

/** The props a live entry puts over its layer's own. */
function liveProps(e: LiveSource): Layer['props'] {
  if (e.kind === 'code') return { code: e.text, lang: e.lang, theme: e.theme, size: e.size, lines: e.lines, liveAt: e.at };
  return { yaw: e.yaw, pitch: e.pitch, zoom: e.zoom, spin: e.spin, spinAt: e.spinAt, liveAt: e.at };
}

/** The scene (and the scenes inside it) with each code and 3D source showing its live state. The saved setup is never touched. */
export function withLiveSources(scene: Scene, raw: unknown): Scene {
  const live = normalizeLiveSources(raw);
  if (!Object.keys(live).length) return scene;
  const set = (x: Scene): Scene => ({
    ...x,
    layers: x.layers.map((l) => {
      const e = live[l.id];
      return e && l.type === 'widget' && l.props.kind === e.kind ? { ...l, props: { ...l.props, ...liveProps(e) } } : l;
    }),
    ...(x.nested ? { nested: x.nested.map(set) } : {}),
  });
  return set(scene);
}

/** The code or 3D layer with this id in the on-air scene or a scene inside it. */
export function liveLayerOf(scene: Scene | null, id: string): Layer | null {
  if (!scene) return null;
  for (const s of [scene, ...(scene.nested ?? [])]) {
    const l = s.layers.find((x) => x.id === id && x.type === 'widget' && (x.props.kind === 'code' || x.props.kind === 'model'));
    if (l) return l;
  }
  return null;
}

/** Entries kept: the newest `entries`, this one last. */
export function keepEntries(all: LiveSources, id: string, entry: LiveSource): LiveSources {
  const rest = Object.entries(all).filter(([k]) => k !== id).slice(-(LIVE_LIMITS.entries - 1));
  return { ...Object.fromEntries(rest), [id]: entry };
}
