/**
 * The optional extras of a short clip: a hook title over the first seconds,
 * an end card with a call to action, auto-zoom (utils/clipZoom.ts) and a
 * music bed ducked under the voice. What may be stored, the key that tells a
 * made file is out of date, hook suggestions without AI, and when the cards
 * show. Pure, no imports.
 *
 * Twin: frontend/lib/clips/clipExtras.ts is the same file (checked by
 * utils/__checks__/clip-extras.check.ts). Change both.
 *
 * Reference: Opus Clip's hook title and "Follow for more" end screens,
 * Submagic's hook + auto zoom + music, CapCut's auto-duck of music under
 * speech. Every extra is off until the person turns it on.
 */

export const HOOK_MIN_SEC = 1;
export const HOOK_MAX_SEC = 3;
export const HOOK_DEFAULT_SEC = 2;
export const HOOK_MAX_CHARS = 80;
export const CTA_MIN_SEC = 2;
export const CTA_MAX_SEC = 3;
export const CTA_DEFAULT_SEC = 2.5;
export const CTA_MAX_CHARS = 60;
export const HANDLE_MAX_CHARS = 60;
/** Music level, a share of full volume; the bed sits well under a voice by default. */
export const MUSIC_DEFAULT_LEVEL = 0.3;
export const MUSIC_FADE_IN_SEC = 1;
export const MUSIC_FADE_OUT_SEC = 1.5;
/** The preview's ducked level, a share of the chosen level (the render's sidechain lands near it). */
export const DUCK_PREVIEW = 0.3;

export type CtaKind = 'follow' | 'episode' | 'custom';
export const CTA_KINDS: ReadonlyArray<{ id: CtaKind; label: string; text: string }> = [
  { id: 'follow', label: 'Follow for more', text: 'Follow for more' },
  { id: 'episode', label: 'Full episode', text: 'Full episode on YouTube' },
  { id: 'custom', label: 'Your own', text: '' },
];

export interface ClipHook { text: string; seconds: number }
export interface ClipCta { kind: CtaKind; text: string; handle: string; seconds: number; logo: boolean }
export interface ClipMusic { file: string; name: string; level: number; duck: boolean }
export interface ClipExtras { hook?: ClipHook; cta?: ClipCta; zoom?: boolean; music?: ClipMusic }

export type ExtrasCheck = { ok: true; extras: ClipExtras } | { ok: false; message: string };

const SOUND_FILE = /^[0-9a-f-]{36}\.(mp3|wav|m4a|ogg|aac)$/;
const r2 = (n: number): number => Math.round(n * 100) / 100;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const clampNum = (v: unknown, min: number, max: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d);
// Built at run time: the frontend compiles for ES2017, which has no Unicode property escapes in literals.
const EMOJI = new RegExp('[\\p{Extended_Pictographic}\\u{FE0F}\\u{200D}\\u{20E3}\\u{1F3FB}-\\u{1F3FF}]', 'gu');

/** Text as drawn: one line, no emoji, no control characters, no braces (they open ASS tags). */
export function cardText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  const plain = Array.from(v.replace(EMOJI, ''), (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 || ch === '{' || ch === '}' || ch === '\\' ? ' ' : ch)).join('');
  return plain.replace(/\s+/g, ' ').trim().slice(0, max);
}

function hookOf(v: unknown): ClipHook | string | undefined {
  if (v === undefined || v === null || v === false) return undefined;
  if (!isObj(v)) return 'The hook must have text and a length.';
  return { text: cardText(v.text, HOOK_MAX_CHARS), seconds: r2(clampNum(v.seconds, HOOK_MIN_SEC, HOOK_MAX_SEC, HOOK_DEFAULT_SEC)) };
}

function ctaOf(v: unknown): ClipCta | string | undefined {
  if (v === undefined || v === null || v === false) return undefined;
  if (!isObj(v)) return 'The end card must have a kind.';
  const kind = CTA_KINDS.find((k) => k.id === v.kind)?.id;
  if (!kind) return 'That end card is not one Cue makes.';
  return {
    kind, text: kind === 'custom' ? cardText(v.text, CTA_MAX_CHARS) : '',
    handle: cardText(v.handle, HANDLE_MAX_CHARS), seconds: r2(clampNum(v.seconds, CTA_MIN_SEC, CTA_MAX_SEC, CTA_DEFAULT_SEC)), logo: v.logo === true,
  };
}

function musicOf(v: unknown): ClipMusic | string | undefined {
  if (v === undefined || v === null || v === false) return undefined;
  if (!isObj(v) || typeof v.file !== 'string' || !SOUND_FILE.test(v.file)) return 'Pick a sound from your library for the music.';
  return { file: v.file, name: cardText(v.name, 120) || 'Music', level: r2(clampNum(v.level, 0.05, 1, MUSIC_DEFAULT_LEVEL)), duck: v.duck !== false };
}

/** What a request may store, cleaned; a message when it is not something Cue makes. */
export function sanitizeExtras(input: unknown): ExtrasCheck {
  if (input === null || input === undefined) return { ok: true, extras: {} };
  if (!isObj(input)) return { ok: false, message: 'Extras must be an object.' };
  const hook = hookOf(input.hook);
  const cta = ctaOf(input.cta);
  const music = musicOf(input.music);
  for (const part of [hook, cta, music]) if (typeof part === 'string') return { ok: false, message: part };
  const out: ClipExtras = {};
  if (hook && typeof hook !== 'string') out.hook = hook;
  if (cta && typeof cta !== 'string') out.cta = cta;
  if (input.zoom === true) out.zoom = true;
  if (music && typeof music !== 'string') out.music = music;
  return { ok: true, extras: out };
}

/** The end card's main line. */
export function ctaLine(cta: ClipCta): string {
  if (cta.kind === 'custom') return cta.text || CTA_KINDS[0].text;
  return CTA_KINDS.find((k) => k.id === cta.kind)?.text ?? CTA_KINDS[0].text;
}

/** What a preset keeps: everything but the hook's words (each clip has its own). */
export function presetExtras(e: ClipExtras): ClipExtras {
  const out: ClipExtras = { ...e };
  if (e.hook) out.hook = { text: '', seconds: e.hook.seconds };
  return out;
}

/** A preset applied to a clip: the preset's extras, keeping the clip's hook words (or the first suggestion). */
export function applyPreset(preset: ClipExtras, current: ClipExtras, suggestion = ''): ClipExtras {
  const out: ClipExtras = { ...preset };
  if (preset.hook) out.hook = { text: current.hook?.text || suggestion, seconds: preset.hook.seconds };
  return out;
}

/** A handle as drawn: '@name', or a website as typed; '' when none. */
export function handleLine(handle: string): string {
  const h = handle.trim();
  if (!h) return '';
  return h.startsWith('@') || /[./]/.test(h) ? h : `@${h}`;
}

/** Only the extras that change the made file: a hook with no text draws nothing. */
export function activeExtras(e: ClipExtras | null | undefined): ClipExtras {
  const out: ClipExtras = {};
  if (!e) return out;
  if (e.hook && e.hook.text) out.hook = e.hook;
  if (e.cta) out.cta = e.cta;
  if (e.zoom) out.zoom = true;
  if (e.music) out.music = e.music;
  return out;
}

export const hasExtras = (e: ClipExtras | null | undefined): boolean => Object.keys(activeExtras(e)).length > 0;

/**
 * One stable line for what the extras make, stored on each made file: '' when
 * none are on (so files made before extras existed stay current).
 */
export function extrasKey(e: ClipExtras | null | undefined): string {
  const a = activeExtras(e);
  if (!Object.keys(a).length) return '';
  const parts: string[] = [];
  if (a.hook) parts.push(`h:${a.hook.seconds}:${a.hook.text}`);
  if (a.cta) parts.push(`c:${a.cta.kind}:${a.cta.seconds}:${a.cta.logo ? 1 : 0}:${a.cta.handle}:${a.cta.text}`);
  if (a.zoom) parts.push('z:1');
  if (a.music) parts.push(`m:${a.music.file}:${a.music.level}:${a.music.duck ? 1 : 0}`);
  return parts.join('|');
}

/** When the hook and the end card show, CLIP seconds; each fits inside the clip and they never overlap. */
export function cardWindows(lengthSec: number, e: ClipExtras | null | undefined): { hook: [number, number] | null; cta: [number, number] | null } {
  const a = activeExtras(e);
  const len = Math.max(0, lengthSec);
  const ctaSec = a.cta ? Math.min(a.cta.seconds, len / 2) : 0;
  const hookSec = a.hook ? Math.min(a.hook.seconds, len - ctaSec) : 0;
  return {
    hook: a.hook && hookSec > 0 ? [0, r2(hookSec)] : null,
    cta: a.cta && ctaSec > 0 ? [r2(len - ctaSec), r2(len)] : null,
  };
}

/** A word in CLIP seconds. */
export interface HookWord { start: number; end: number; text: string }

const HOOK_PHRASES = /\b(here'?s (why|how|what)|the (thing|truth|secret|problem|mistake)|nobody|no one|most people|stop|never|you need|the reason|what if|why do|how to|biggest|worst|best)\b/i;

function sentences(words: ReadonlyArray<HookWord>): HookWord[][] {
  const out: HookWord[][] = [];
  let cur: HookWord[] = [];
  for (let i = 0; i < words.length; i++) {
    cur.push(words[i]);
    const next = words[i + 1];
    if (/[.!?]["')\]]*$/.test(words[i].text) || !next || next.start - words[i].end > 0.8) { out.push(cur); cur = []; }
  }
  return out;
}

/** How strongly a sentence opens a clip: a hook phrase, a question, a number, a strong ending; mid length. */
function hookScore(text: string, n: number, index: number): number {
  let s = 0;
  if (HOOK_PHRASES.test(text)) s += 3;
  if (/\?$/.test(text)) s += 2;
  if (/!$/.test(text)) s += 1;
  if (/\d/.test(text)) s += 1;
  if (n >= 4 && n <= 12) s += 2; else if (n > 18 || n < 3) s -= 2;
  return s - index * 0.3;
}

/** A sentence shortened to a title: at most HOOK_MAX_CHARS, cut on a word, no trailing comma. */
function asTitle(text: string): string {
  let t = text.replace(/\s+/g, ' ').trim();
  if (t.length > HOOK_MAX_CHARS) t = t.slice(0, HOOK_MAX_CHARS).replace(/\s+\S*$/, '');
  t = t.replace(/[,;:]+$/, '');
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

/**
 * Hook titles from what is said in the clip, without AI: its sentences ranked
 * by how strongly they open (a hook phrase, a question, a number, a short
 * complete thought), the first strong one first. Up to three, no repeats.
 */
export function hookSuggestions(words: ReadonlyArray<HookWord>, max = 3): string[] {
  const ranked = sentences(words)
    .map((s, i) => { const text = cardText(s.map((w) => w.text).join(' '), 200); return { text, score: hookScore(text, s.length, i), i }; })
    .filter((s) => s.text.split(' ').length >= 3)
    .sort((a, b) => b.score - a.score || a.i - b.i);
  const out: string[] = [];
  for (const r of ranked) {
    const t = asTitle(r.text);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

/** Someone is talking at clip time `t` (within a short tail), for the preview's ducking. */
export function speechAt(words: ReadonlyArray<HookWord>, t: number): boolean {
  return words.some((w) => t >= w.start - 0.05 && t <= w.end + 0.25);
}
