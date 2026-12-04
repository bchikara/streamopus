/**
 * The manifest of an imported show pack (docs/THEME_PACKS.md 3 and 6), read
 * from either format the owner accepts (2026-12-03):
 * - Cue's own `.cuepack`: `pack.json` at the root;
 * - the owner's theme folder (contract kazenomichi 1.1): `theme.json` at the
 *   root, converted here. theme.json becomes the manifest, the six screen
 *   slots map to Cue's scenes, the `audio` slot is dropped (Cue's alert voice
 *   speaks), and the stinger becomes its exported WebM with the cut point read
 *   from `scenes/stinger.js`.
 * Pure: file names and text in, a clean manifest (or one line why not) out.
 * Checked by utils/__checks__/pack-files.check.ts.
 */

import { lookFilesProblem, readLookChoice, type PackLook } from './packLookFile';
import type { PackBuild } from './packBuild';

export const PACK_FORMAT = 1;
export const IMPORT_SLOTS = ['startingSoon', 'live', 'liveNoCam', 'brb', 'ending', 'offline'] as const;
export type ImportSlot = (typeof IMPORT_SLOTS)[number];
export const OVERLAY_IMPORT_SLOTS: readonly ImportSlot[] = ['live', 'liveNoCam'];
export const CONTRACTS = ['kazenomichi-1.1', 'cue-widget-1', 'cue-look-1', 'cue-build-1'] as const;
/** Contracts a code pack can never claim: a look and a pack made in Cue's builder carry no code. */
const CODE_FREE: readonly string[] = ['cue-look-1', 'cue-build-1'];
export type Contract = (typeof CONTRACTS)[number];

export interface Rect { x: number; y: number; width: number; height: number }
export interface PackManifest {
  format: 1; id: string; name: string; version: string; legal: string; contract: Contract;
  accent: string; tokens: Record<string, string>; palettes: string[];
  copy: Record<string, string>; webcam: Rect | null; chatSlot: Rect | null;
  moments: string[]; lowerThirds: Array<{ title: string; subtitle: string }>; ticker: string[];
  css: string[]; options: Record<string, unknown>;
  slots: Partial<Record<ImportSlot, { entry: string; overlay: boolean }>>;
  stinger: { file: string; cutAt: number; ms: number } | null;
  fallback: { still?: string; loop?: string };
  /** A code-free look pack (utils/packLookFile.ts): Cue's own pack `base` with the creator's choices; no slots, no files. */
  look?: PackLook;
  /** A pack made in Cue's theme builder (utils/packBuild.ts): Cue's own layers and the pack's pictures and videos; no slots, no code. */
  build?: PackBuild;
}
/** `buildRaw`: a builder pack's `build` as the file has it; services/packs/importPack.ts checks it with utils/packBuild.ts before anything is kept. */
export type Read = { ok: true; manifest: PackManifest; files: Map<string, Buffer>; dropped: string[]; buildRaw?: unknown } | { ok: false; message: string };

/** The owner's slot names to Cue's. */
const THEME_SLOTS: Record<string, ImportSlot> = { journey: 'startingSoon', gameplay: 'live', 'gameplay-nocam': 'liveNoCam', brb: 'brb', ending: 'ending', offline: 'offline' };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const hex = (v: unknown): string => (typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v) ? v : '');
const list = (v: unknown, max: number, len: number): string[] => (Array.isArray(v) ? v.map((x) => text(x, len)).filter(Boolean).slice(0, max) : []);
const fileRef = (v: unknown): string => (typeof v === 'string' && /^[\w.-]+(\/[\w.-]+)*$/.test(v) && !v.split('/').includes('..') ? v : '');

function rect(v: unknown): Rect | null {
  if (!isObj(v)) return null;
  const n = (k: string, max: number) => { const x = Number(v[k]); return Number.isFinite(x) ? Math.min(max, Math.max(0, Math.round(x))) : NaN; };
  const r = { x: n('x', 1920), y: n('y', 1080), width: n('width', 1920), height: n('height', 1080) };
  return Object.values(r).some((x) => Number.isNaN(x)) || r.width < 8 || r.height < 8 ? null : r;
}

/** Free-form options, kept only as plain JSON up to 8 KB. */
function options(v: unknown): Record<string, unknown> {
  if (!isObj(v)) return {};
  const s = JSON.stringify(v);
  return s.length <= 8192 ? (JSON.parse(s) as Record<string, unknown>) : {};
}

/** Files under one shared top folder (a zipped folder) move up to the root. */
export function stripTopFolder(paths: string[]): string {
  const tops = new Set(paths.map((p) => (p.includes('/') ? p.split('/')[0] : '')));
  if (tops.size !== 1) return '';
  const [top] = [...tops];
  return top && !paths.includes('pack.json') && !paths.includes('theme.json') ? `${top}/` : '';
}

function tokensOf(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isObj(v)) return out;
  for (const [k, c] of Object.entries(v).slice(0, 40)) if (/^[\w-]{1,40}$/.test(k) && hex(c)) out[k] = hex(c);
  return out;
}

function lowerThirds(v: unknown): PackManifest['lowerThirds'] {
  return Array.isArray(v) ? v.filter(isObj).slice(0, 20).map((l) => ({ title: text(l.title, 80), subtitle: text(l.subtitle, 120) })).filter((l) => l.title) : [];
}

function common(raw: Record<string, unknown>): Omit<PackManifest, 'contract' | 'css' | 'slots' | 'stinger' | 'fallback'> | string {
  const id = typeof raw.id === 'string' && /^[a-z0-9][a-z0-9-]{0,47}$/.test(raw.id) ? raw.id : '';
  if (!id) return 'The pack needs an id in lowercase letters, numbers and dashes.';
  const name = text(raw.name, 60);
  if (!name) return 'The pack needs a name.';
  const version = typeof raw.version === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(raw.version) ? raw.version : '';
  if (!version) return 'The pack needs a version like 1.0.0.';
  const copy: Record<string, string> = {};
  if (isObj(raw.copy)) for (const [k, v] of Object.entries(raw.copy).slice(0, 20)) if (/^\w{1,40}$/.test(k) && text(v, 300)) copy[k] = text(v, 300);
  return {
    format: 1, id, name, version, legal: text(raw.legal, 600), accent: hex(raw.accent) || '#C7F000', tokens: tokensOf(raw.tokens),
    palettes: list(raw.palettes, 12, 40).filter((p) => /^[\w-]+$/.test(p)), copy, webcam: rect(raw.webcam), chatSlot: rect(raw.chatSlot),
    moments: list(raw.moments, 20, 40), lowerThirds: lowerThirds(raw.lowerThirds), ticker: list(raw.ticker, 20, 200), options: options(raw.options),
  };
}

/** Parts of the owner's folder Cue does not use. */
function dropReason(p: string): string | null {
  if (/(^|\/)\.DS_Store$|(^|\/)__MACOSX\//.test(p)) return 'system file';
  if (/\.md$/i.test(p)) return 'notes';
  if (/^scripts\//.test(p)) return 'build scripts';
  if (/^skins\//.test(p)) return 'Streamlabs widget skins (Cue draws alerts and chat)';
  if (p === 'scenes/audio.js') return 'the audio slot (Cue\'s alert voice speaks)';
  if (/^exports\//.test(p) && p !== 'exports/stinger.webm') return 'extra export';
  if (/^node_modules\//.test(p) || /\.map$/i.test(p)) return 'build output';
  return null;
}

/** Absolute imports of the theme's own folder (`/themes/<id>/x.js`) become relative, so they load from the pack's own path. */
export function rewriteSelfImports(path: string, source: string, id: string): string {
  const depth = path.split('/').length - 1;
  const up = depth ? '../'.repeat(depth) : './';
  return source.split(`/themes/${id}/`).join(up);
}

/** Cut point and length from the comment at the top of the owner's stinger.js. */
export function stingerTiming(source: string): { cutAt: number; ms: number } {
  const cut = /transition point\s+(\d{2,5})\s*ms/i.exec(source);
  const full = /full\s+(\d+(?:\.\d+)?)s/i.exec(source);
  return { cutAt: cut ? Math.min(5000, Number(cut[1])) : 500, ms: full ? Math.min(5000, Math.round(Number(full[1]) * 1000)) : 1200 };
}

function fromTheme(raw: Record<string, unknown>, files: Map<string, Buffer>): Read {
  const base = common(raw);
  if (typeof base === 'string') return { ok: false, message: base };
  const dropped: string[] = [];
  for (const p of [...files.keys()]) {
    const why = dropReason(p);
    if (why) { files.delete(p); dropped.push(`${p} (${why})`); }
  }
  for (const [p, b] of files) if (/\.m?js$/.test(p)) files.set(p, Buffer.from(rewriteSelfImports(p, b.toString('utf8'), base.id), 'utf8'));
  const slots: PackManifest['slots'] = {};
  for (const [theirs, ours] of Object.entries(THEME_SLOTS)) if (files.has(`scenes/${theirs}.js`)) slots[ours] = { entry: `scenes/${theirs}.js`, overlay: OVERLAY_IMPORT_SLOTS.includes(ours) };
  const stingerJs = files.get('scenes/stinger.js');
  const timing = stingerJs ? stingerTiming(stingerJs.toString('utf8')) : { cutAt: 500, ms: 1200 };
  const stinger = files.has('exports/stinger.webm') ? { file: 'exports/stinger.webm', ...timing } : null;
  const still = [...files.keys()].find((p) => /^plates\/.+\.(jpe?g|png|webp)$/i.test(p));
  const css = list(raw.css, 20, 200).map(fileRef).filter((c) => c && files.has(c));
  return finish({ ...base, contract: 'kazenomichi-1.1', css, slots, stinger, fallback: { ...(still ? { still } : {}), ...(stinger ? { loop: stinger.file } : {}) } }, files, dropped);
}

/** A code-free look pack: only pack.json, naming one of Cue's own packs and the creator's choices. */
function fromLook(raw: Record<string, unknown>, files: Map<string, Buffer>): Read {
  const extra = lookFilesProblem([...files.keys()]);
  if (extra) return { ok: false, message: extra };
  const look = readLookChoice(raw.look);
  if (typeof look === 'string') return { ok: false, message: look };
  const base = common({ ...raw, ...(isObj(raw.presets) ? raw.presets : {}) });
  if (typeof base === 'string') return { ok: false, message: base };
  return { ok: true, manifest: { ...base, contract: 'cue-look-1', css: [], options: {}, slots: {}, stinger: null, fallback: {}, look }, files, dropped: [] };
}

/**
 * A pack made in Cue's builder: pack.json plus pictures, videos and sounds
 * under assets/. Its scenes are checked by the importer (utils/packBuild.ts)
 * with the same rules as a save from the builder; here only the files.
 */
function fromBuild(raw: Record<string, unknown>, files: Map<string, Buffer>): Read {
  const base = common({ ...raw, ...(isObj(raw.presets) ? raw.presets : {}) });
  if (typeof base === 'string') return { ok: false, message: base };
  const extra = [...files.keys()].find((p) => p !== 'pack.json' && !/^assets\/[\w-]+\.(png|jpe?g|gif|webp|svg|webm|mp4|mp3|ogg|wav|m4a)$/i.test(p));
  if (extra) return { ok: false, message: `A pack made in Cue carries only pictures, videos and sounds under assets/; ${extra} is not allowed in it.` };
  if (!isObj(raw.build)) return { ok: false, message: 'pack.json needs its "build" section.' };
  files.delete('pack.json');
  return { ok: true, manifest: { ...base, contract: 'cue-build-1', css: [], options: {}, slots: {}, stinger: null, fallback: {} }, files, dropped: [], buildRaw: raw.build };
}

function fromCuepack(raw: Record<string, unknown>, files: Map<string, Buffer>): Read {
  if (raw.format !== PACK_FORMAT) return { ok: false, message: typeof raw.format === 'number' && raw.format > PACK_FORMAT ? 'This pack was made for a newer Cue. Update Cue and try again.' : 'pack.json needs "format": 1.' };
  if (raw.kind === 'look') return fromLook(raw, files);
  if (raw.kind === 'build') return fromBuild(raw, files);
  const base = common({ ...raw, ...(isObj(raw.brand) ? { accent: raw.brand.accent, tokens: raw.brand.tokens } : {}), ...(isObj(raw.presets) ? raw.presets : {}) });
  if (typeof base === 'string') return { ok: false, message: base };
  const contract = (CONTRACTS as readonly string[]).includes(String(raw.contract)) && !CODE_FREE.includes(String(raw.contract)) ? (raw.contract as Contract) : 'cue-widget-1';
  const slots: PackManifest['slots'] = {};
  if (isObj(raw.slots)) for (const s of IMPORT_SLOTS) {
    const v = raw.slots[s];
    const entry = fileRef(isObj(v) ? v.entry : v);
    if (entry) slots[s] = { entry, overlay: OVERLAY_IMPORT_SLOTS.includes(s) };
  }
  const st = isObj(raw.stinger) ? raw.stinger : null;
  const stingerFile = st ? fileRef(st.file) : '';
  const stinger = stingerFile ? { file: stingerFile, cutAt: Math.min(5000, Math.max(0, Number(st?.cutAt) || 500)), ms: Math.min(5000, Math.max(200, Number(st?.ms) || 1200)) } : null;
  const fb = isObj(raw.fallback) ? raw.fallback : {};
  const fallback = { ...(fileRef(fb.still) ? { still: fileRef(fb.still) } : {}), ...(fileRef(fb.loop) ? { loop: fileRef(fb.loop) } : {}) };
  return finish({ ...base, contract, css: list(raw.css, 20, 200).map(fileRef).filter(Boolean), slots, stinger, fallback }, files, []);
}

/** Every file the manifest names must be in the pack, with the right kind. */
function finish(m: PackManifest, files: Map<string, Buffer>, dropped: string[]): Read {
  if (!Object.keys(m.slots).length) return { ok: false, message: 'The pack has no scenes. A theme needs at least one of scenes/journey.js, gameplay, brb, ending or offline.' };
  for (const [slot, s] of Object.entries(m.slots)) {
    if (!/\.m?js$/.test(s.entry) || !files.has(s.entry)) return { ok: false, message: `The ${slot} scene ${s.entry || ''} is missing from the pack.` };
  }
  for (const c of m.css) if (!/\.css$/.test(c) || !files.has(c)) return { ok: false, message: `${c} is listed but missing from the pack.` };
  if (m.stinger && (!/\.(webm|mp4)$/.test(m.stinger.file) || !files.has(m.stinger.file))) return { ok: false, message: `The stinger ${m.stinger.file} is missing from the pack.` };
  if (m.fallback.still && !files.has(m.fallback.still)) delete m.fallback.still;
  if (m.fallback.loop && !files.has(m.fallback.loop)) delete m.fallback.loop;
  return { ok: true, manifest: m, files, dropped };
}

/** Reads either format from the unpacked files (paths already cleaned by utils/packZip.ts). */
export function readManifest(input: Array<{ path: string; data: Buffer }>): Read {
  const prefix = stripTopFolder(input.map((f) => f.path));
  const files = new Map<string, Buffer>();
  for (const f of input) files.set(prefix ? f.path.slice(prefix.length) : f.path, f.data);
  const json = (p: string): Record<string, unknown> | null | 'bad' => {
    const b = files.get(p);
    if (!b) return null;
    try { const v = JSON.parse(b.toString('utf8')) as unknown; return isObj(v) ? v : 'bad'; } catch { return 'bad'; }
  };
  const pack = json('pack.json');
  if (pack === 'bad') return { ok: false, message: 'pack.json is not valid JSON.' };
  if (pack) return fromCuepack(pack, files);
  const theme = json('theme.json');
  if (theme === 'bad') return { ok: false, message: 'theme.json is not valid JSON.' };
  if (theme) return fromTheme(theme, files);
  return { ok: false, message: 'This is not a show pack: there is no pack.json or theme.json at its top.' };
}
