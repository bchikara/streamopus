import type { Layer } from './scene';

/**
 * The poll or question on stream (backend utils/interactState.ts airGraphic),
 * carried in the show state, so the stream renderer, the studio program view
 * and a guest's "What viewers see" draw the same graphic. Turned into one
 * locked widget layer (components/stage/InteractWidgets.tsx) in the brand's
 * colours; Clean feed hides it like every other overlay.
 */

export type InteractAir =
  | { kind: 'poll'; id: string; question: string; pollKind: 'single' | 'multi' | 'words'; status: 'open' | 'closed'; quiz: boolean; voters: number; options: Array<{ label: string; votes: number; pct: number; correct: boolean }>; words: Array<{ text: string; count: number }> }
  | { kind: 'question'; id: string; text: string; name: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0);

function readOptions(raw: unknown): Extract<InteractAir, { kind: 'poll' }>['options'] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 10).filter(isObj).map((o) => ({ label: str(o.label, 80), votes: num(o.votes), pct: Math.min(100, num(o.pct)), correct: o.correct === true }));
}

function readWords(raw: unknown): Array<{ text: string; count: number }> {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 15).filter(isObj).map((w) => ({ text: str(w.text, 30), count: num(w.count) })).filter((w) => w.text);
}

/** The graphic from the show state, or null when there is none or it is malformed. */
export function readAir(raw: unknown): InteractAir | null {
  if (!isObj(raw) || typeof raw.id !== 'string') return null;
  if (raw.kind === 'question') {
    const text = str(raw.text, 300);
    return text ? { kind: 'question', id: raw.id, text, name: str(raw.name, 60) } : null;
  }
  if (raw.kind !== 'poll') return null;
  const pollKind = raw.pollKind === 'multi' || raw.pollKind === 'words' ? raw.pollKind : 'single';
  return {
    kind: 'poll', id: raw.id, question: str(raw.question, 200), pollKind, status: raw.status === 'closed' ? 'closed' : 'open',
    quiz: raw.quiz === true, voters: num(raw.voters), options: readOptions(raw.options), words: readWords(raw.words),
  };
}

const LOOK = { color: '#ffffff', accent: '@accent', background: '#0A0A0Acc', size: 2.2 };

function layer(id: string, kind: string, at: Pick<Layer, 'x' | 'y' | 'w' | 'h'>, props: Layer['props']): Layer {
  return { id, type: 'widget', name: kind, ...at, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: true, props: { ...LOOK, kind, ...props } };
}

/**
 * The layer to draw. A poll sits on the right third (StreamYard and Restream
 * put poll results beside the people, not over faces); a question is a
 * lower-third card, lifted when a fired lower third already uses the bottom.
 */
export function interactLayers(raw: unknown, lowerThirdOn: boolean): Layer[] {
  const air = readAir(raw);
  if (!air) return [];
  if (air.kind === 'question') {
    return [layer(`show-qa-${air.id}`, 'question', { x: 4, y: lowerThirdOn ? 50 : 70, w: 58, h: 20 }, { data: JSON.stringify(air), enter: true })];
  }
  const rows = air.pollKind === 'words' ? 6 : air.options.length;
  const h = Math.min(86, 18 + rows * 9);
  return [layer(`show-poll-${air.id}`, 'poll', { x: 62, y: Math.max(4, (100 - h) / 2), w: 34, h }, { data: JSON.stringify(air), enter: true })];
}

/** The graphic a widget layer carries (props.data), for the renderer. */
export function airOfLayer(p: Layer['props']): InteractAir | null {
  try { return readAir(JSON.parse(String(p.data ?? ''))); } catch { return null; }
}
