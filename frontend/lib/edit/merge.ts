import type { EditDoc } from './doc';
import { mergeClips, type Range } from './cutMerge';

/**
 * Three-way merge of two edit documents that started from the same saved one
 * (tracker collab-coediting, phase 1). Used when someone else's save lands
 * while this editor holds changes of its own, and by undo after such a merge.
 *
 * The document is cut into PARTS (the cuts, the captions' look, each added
 * layer, each sound, each person's settings, ...). A part only one side
 * changed takes that side's value; a part both changed the same way is kept;
 * a part both changed differently is a conflict and `kept` wins, so a save
 * already stored on the server is never overwritten by a merge. Conflicts are
 * reported by name so the editor can say so and offer "Use mine".
 *
 * Model: Figma's multiplayer (last writer per property, server ordered) at
 * the grain of an edit's parts, not Google Docs' character OT. The cuts are
 * the exception (phase 2): they merge as operations on the take
 * (lib/edit/cutMerge.ts), so two people cutting at once both keep their cuts.
 */

type Json = unknown;
type Rec = Record<string, Json>;

/** What a person reads: "the captions", "the cuts". */
export type PartName = string;

export interface Merged {
  doc: EditDoc; conflicts: PartName[]; /** Parts `incoming` changed that made it into the result. */ took: PartName[];
  /** Stretches of the take (SOURCE seconds) both sides cut: both cuts are kept, the editor says so. */ overlaps: Range[];
}

/** Lists merged item by item (by `id`, or `clip` for transitions). */
const BY_ID: Record<string, string> = { overlays: 'id', sounds: 'id', layouts: 'id', zooms: 'id', angles: 'id', transitions: 'clip', markers: 'id', sources: 'id' };
/** Records merged key by key. */
const BY_KEY = new Set(['people', 'camOffsets', 'audio']);
/** Caption fields that are sets of word times: adds and removes of both sides are kept. */
const CAPTION_SETS = new Set(['splits', 'joins', 'lineBreaks', 'hidden']);

const LABELS: Record<string, string> = {
  clips: 'the cuts', people: 'the people', layouts: 'the layouts', overlays: 'the titles and added layers', sounds: 'the music and sounds',
  captions: 'the captions', audio: 'the sound settings', sources: 'the added sources', zooms: 'the zooms', angles: 'the camera switches',
  camOffsets: 'the camera sync', transitions: 'the transitions', transitionDefault: 'the transitions', markers: 'the markers',
  exportPreset: 'the export preset', format: 'the format',
};
/** The words for a top-level part of the document. */
export const partLabel = (key: string): PartName => LABELS[key] ?? 'the edit';

/** Same value, whatever order an object's keys came back in. */
export function stable(v: Json): string {
  if (v === undefined) return 'u';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  const o = v as Rec;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
}
const same = (a: Json, b: Json) => stable(a) === stable(b);

interface Pick { value: Json; conflict: boolean; took: boolean; overlaps?: Range[] }

/** One atomic value. */
function pick(base: Json, kept: Json, incoming: Json): Pick {
  if (same(kept, incoming)) return { value: kept, conflict: false, took: false };
  if (same(base, incoming)) return { value: kept, conflict: false, took: false };
  if (same(base, kept)) return { value: incoming, conflict: false, took: true };
  return { value: kept, conflict: true, took: false };
}

const asRec = (v: Json): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {});
const asList = (v: Json): Rec[] => (Array.isArray(v) ? (v as Rec[]) : []);

/** Key by key; a key is atomic (or a set, for caption word lists). */
function mergeRecord(base: Json, kept: Json, incoming: Json, sets?: Set<string>): Pick {
  if (same(kept, incoming)) return { value: kept, conflict: false, took: false };
  const b = asRec(base), k = asRec(kept), i = asRec(incoming);
  const out: Rec = {};
  let conflict = false, took = false;
  for (const key of new Set([...Object.keys(k), ...Object.keys(i), ...Object.keys(b)])) {
    const p = sets?.has(key) ? mergeSet(b[key], k[key], i[key]) : pick(b[key], k[key], i[key]);
    conflict ||= p.conflict; took ||= p.took;
    if (p.value !== undefined) out[key] = p.value;
  }
  const empty = Object.keys(out).length === 0 && kept === undefined && incoming === undefined;
  return { value: empty ? undefined : out, conflict, took };
}

/** A set of values: what either side added stays, what either side removed goes. */
function mergeSet(base: Json, kept: Json, incoming: Json): Pick {
  if (same(kept, incoming)) return { value: kept, conflict: false, took: false };
  const key = (x: Json) => stable(x);
  const b = new Set(asList(base).map(key));
  const inI = new Set(asList(incoming).map(key));
  const inK = new Set(asList(kept).map(key));
  const gone = [...b].filter((x) => !inI.has(x));
  const out: Json[] = asList(kept).filter((x) => !gone.includes(key(x)));
  for (const x of asList(incoming)) if (!inK.has(key(x)) && !b.has(key(x))) out.push(x);
  const sorted = out.every((x) => typeof x === 'number') ? (out as number[]).sort((x, y) => x - y) : out;
  const value = sorted.length || Array.isArray(kept) || Array.isArray(incoming) ? sorted : undefined;
  return { value, conflict: false, took: !same(value, kept) };
}

/** Item by item, in `kept`'s order; items only `incoming` added follow. */
function mergeList(base: Json, kept: Json, incoming: Json, idKey: string): Pick {
  if (same(kept, incoming)) return { value: kept, conflict: false, took: false };
  const id = (x: Rec) => String(x[idKey]);
  const index = (l: Rec[]) => new Map(l.map((x) => [id(x), x]));
  const b = index(asList(base)), i = index(asList(incoming)), k = index(asList(kept));
  let conflict = false, took = false;
  const out: Rec[] = [];
  const settle = (key: string) => {
    const p = pick(b.get(key), k.get(key), i.get(key));
    conflict ||= p.conflict; took ||= p.took;
    if (p.value !== undefined) out.push(p.value as Rec);
  };
  for (const x of asList(kept)) settle(id(x));
  for (const x of asList(incoming)) if (!k.has(id(x))) settle(id(x));
  const value = out.length || Array.isArray(kept) ? out : undefined;
  return { value, conflict, took };
}

/** The cuts: only one side changed them, that side; both, their operations replayed on the saved side (lib/edit/cutMerge.ts). */
function mergeCuts(base: Json, kept: Json, incoming: Json): Pick {
  const p = pick(base, kept, incoming);
  if (!p.conflict) return p;
  const m = mergeClips(base, kept, incoming);
  return { value: m.clips, conflict: m.conflict, took: m.took, overlaps: m.overlaps };
}

function mergeKey(key: string, base: Json, kept: Json, incoming: Json): Pick {
  if (key === 'clips') return mergeCuts(base, kept, incoming);
  if (BY_ID[key]) return mergeList(base, kept, incoming, BY_ID[key]);
  if (key === 'captions') return mergeCaptions(base, kept, incoming);
  if (BY_KEY.has(key)) return mergeRecord(base, kept, incoming);
  return pick(base, kept, incoming);
}

/** The captions: word lists as sets, the look and its preset name together, on/off alone. */
function mergeCaptions(base: Json, kept: Json, incoming: Json): Pick {
  if (same(kept, incoming) || same(base, incoming)) return { value: kept, conflict: false, took: false };
  if (same(base, kept)) return { value: incoming, conflict: false, took: true };
  const look = (v: Json) => ({ style: asRec(v).style, look: asRec(v).look });
  const lp = pick(look(base), look(kept), look(incoming));
  const rest = (v: Json) => { const { style: _s, look: _l, ...r } = asRec(v); return r; };
  const rp = mergeRecord(rest(base), rest(kept), rest(incoming), CAPTION_SETS);
  const lv = lp.value as Rec;
  const value: Rec = { ...(rp.value as Rec), ...(lv.style !== undefined ? { style: lv.style } : {}), ...(lv.look !== undefined ? { look: lv.look } : {}) };
  return { value, conflict: lp.conflict || rp.conflict, took: lp.took || rp.took };
}

/**
 * Merges `incoming`'s changes since `base` into `kept`. On a part both
 * changed differently, `kept` wins and the part is named in `conflicts`.
 */
export function merge3(base: EditDoc, kept: EditDoc, incoming: EditDoc): Merged {
  const b = base as unknown as Rec, k = kept as unknown as Rec, i = incoming as unknown as Rec;
  const out: Rec = {};
  const conflicts = new Set<PartName>();
  const took = new Set<PartName>();
  let overlaps: Range[] = [];
  for (const key of new Set([...Object.keys(k), ...Object.keys(i), ...Object.keys(b)])) {
    const p = mergeKey(key, b[key], k[key], i[key]);
    if (p.overlaps) overlaps = p.overlaps;
    if (p.conflict) conflicts.add(partLabel(key));
    if (p.took) took.add(partLabel(key));
    if (p.value !== undefined) out[key] = p.value;
  }
  return { doc: out as unknown as EditDoc, conflicts: [...conflicts], took: [...took], overlaps };
}

/** The top-level parts that differ between two documents. */
export function changedKeys(a: EditDoc, b: EditDoc): string[] {
  const x = a as unknown as Rec, y = b as unknown as Rec;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((key) => !same(x[key], y[key]));
}

/** Plain words for the parts that changed: "the captions and the cuts". */
export function partsText(keys: string[]): string {
  const names = [...new Set(keys.map(partLabel))];
  if (names.length === 0) return 'the edit';
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, 2).join(', ')} and more`;
}

/** The value of one part, taken from `from` into `into` ("Use mine" after a conflict). */
export function withParts(into: EditDoc, from: EditDoc, names: PartName[]): EditDoc {
  const out = { ...(into as unknown as Rec) };
  const src = from as unknown as Rec;
  for (const key of new Set([...Object.keys(out), ...Object.keys(src)])) {
    if (!names.includes(partLabel(key))) continue;
    if (src[key] === undefined) delete out[key]; else out[key] = src[key];
  }
  return out as unknown as EditDoc;
}
