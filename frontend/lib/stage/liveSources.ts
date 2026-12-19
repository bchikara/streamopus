import type { Layer, Scene } from './scene';

/**
 * The code and 3D sources (tracker live-presentation-misc). Mirrors backend
 * utils/liveSources.ts: the presenter's changes are kept on the session and
 * arrive written into the on-air scene's layer props, so every renderer (the
 * studio, guests' "What viewers see", /egress) draws the same code and the
 * same view of the model. Follow-the-presenter pattern (VS Code Live Share
 * "follow", Figma spotlight): one person drives, everyone shows that view.
 * Auto-rotate is anchored in server time, so renderers turn in step. Pure.
 */

export const CODE_LANGS = ['plain', 'javascript', 'typescript', 'python', 'go', 'rust', 'java', 'c', 'cpp', 'csharp', 'ruby', 'php', 'swift', 'kotlin', 'bash', 'sql', 'html', 'css', 'json', 'yaml', 'markdown'] as const;
export type CodeLang = (typeof CODE_LANGS)[number];
export const LANG_LABEL: Record<CodeLang, string> = {
  plain: 'Plain text', javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python', go: 'Go', rust: 'Rust', java: 'Java', c: 'C', cpp: 'C++',
  csharp: 'C#', ruby: 'Ruby', php: 'PHP', swift: 'Swift', kotlin: 'Kotlin', bash: 'Shell', sql: 'SQL', html: 'HTML', css: 'CSS', json: 'JSON', yaml: 'YAML', markdown: 'Markdown',
};
export type CodeTheme = 'dark' | 'light';

export const LIVE_LIMITS = { codeChars: 8000, codeLines: 400, sizeMin: 0.8, sizeMax: 4, zoomMin: 0.25, zoomMax: 4, pitchMax: 85 } as const;
/** Auto-rotate speed, degrees per second (backend SPIN_DEG_PER_S). */
export const SPIN_DEG_PER_S = 24;

const LINES = /^\d{1,4}(-\d{1,4})?(,\d{1,4}(-\d{1,4})?)*$/;
const finite = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** A typed line spec ("3-5, 9") without spaces, or '' when it does not read as one. */
export function cleanLines(v: string): string {
  const s = v.replace(/\s+/g, '').slice(0, 80);
  return LINES.test(s) ? s : '';
}

/** The 1-based line numbers a spec names (ranges either way round). */
export function linesOf(spec: string, max: number = LIVE_LIMITS.codeLines): number[] {
  if (!LINES.test(spec)) return [];
  const out = new Set<number>();
  for (const part of spec.split(',')) {
    const [a, b] = part.split('-').map(Number);
    const lo = Math.max(1, Math.min(a, b ?? a)), hi = Math.min(max, Math.max(a, b ?? a));
    for (let i = lo; i <= hi; i++) out.add(i);
  }
  return [...out].sort((x, y) => x - y);
}

/** The lines a text selection covers, as a spec ("4" or "4-7"): "Point at these lines" in the code desk. */
export function selectionLines(text: string, start: number, end: number): string {
  const a = text.slice(0, Math.max(0, start)).split('\n').length;
  const trimmed = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const b = text.slice(0, Math.max(start, trimmed)).split('\n').length;
  return a === b ? String(a) : `${a}-${b}`;
}

export const wrapDeg = (d: number): number => ((d % 360) + 360) % 360;

export interface CodeLook { code: string; lang: CodeLang; theme: CodeTheme; size: number; lines: string; numbers: boolean }
export interface ModelLook { src: string; yaw: number; pitch: number; zoom: number; spin: boolean; spinAt: number }

export function codeOf(p: Layer['props']): CodeLook {
  return {
    code: String(p.code ?? ''), lang: (CODE_LANGS as readonly string[]).includes(String(p.lang)) ? (p.lang as CodeLang) : 'plain',
    theme: p.theme === 'light' ? 'light' : 'dark', size: clamp(finite(p.size, 1.6), LIVE_LIMITS.sizeMin, LIVE_LIMITS.sizeMax),
    lines: typeof p.lines === 'string' && LINES.test(p.lines) ? p.lines : '', numbers: p.numbers !== false,
  };
}

export function modelOf(p: Layer['props']): ModelLook {
  return {
    src: typeof p.src === 'string' ? p.src : '', yaw: wrapDeg(finite(p.yaw, 30)), pitch: clamp(finite(p.pitch, 15), -LIVE_LIMITS.pitchMax, LIVE_LIMITS.pitchMax),
    zoom: clamp(finite(p.zoom, 1), LIVE_LIMITS.zoomMin, LIVE_LIMITS.zoomMax), spin: p.spin === true, spinAt: finite(p.spinAt, 0),
  };
}

/** Where the model faces at server time `now` (same rule as the backend's yawAt). */
export function yawAt(m: Pick<ModelLook, 'yaw' | 'spin' | 'spinAt'>, now: number): number {
  return m.spin && m.spinAt > 0 ? wrapDeg(m.yaw + (SPIN_DEG_PER_S * Math.max(0, now - m.spinAt)) / 1000) : wrapDeg(m.yaw);
}

/** The shortest signed turn from `from` to `to`, in degrees (-180, 180]. */
export function turnTo(from: number, to: number): number {
  const d = wrapDeg(to - from);
  return d > 180 ? d - 360 : d;
}

/** One step of a critically damped follow: how far toward the target to move after `dtMs` (the camera glides, never jumps). */
export const followStep = (dtMs: number, rate = 10): number => 1 - Math.exp(-(rate * Math.max(0, dtMs)) / 1000);

/** The first line a highlight names, for scrolling it into view; 0 when none. */
export const firstLine = (spec: string): number => linesOf(spec)[0] ?? 0;

/** Visible code and 3D sources of the program scene and the scenes inside it, for the studio's controls. */
export function liveSourceLayers(scene: Scene): Layer[] {
  const all = [scene, ...(scene.nested ?? [])].flatMap((s) => s.layers);
  return all.filter((l) => l.visible && l.type === 'widget' && (l.props.kind === 'code' || l.props.kind === 'model'));
}

/** Text the server would keep (backend cleanCode), so the desk shows what everyone sees. */
export function cleanCode(v: string): string {
  const text = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, LIVE_LIMITS.codeChars);
  return text.split('\n').slice(0, LIVE_LIMITS.codeLines).join('\n');
}
