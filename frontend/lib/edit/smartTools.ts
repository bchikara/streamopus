/**
 * The smart editing tools' pure rules: clean-up suggestions of every source
 * of a multi-source edit placed on the one source axis, shot cut points shown
 * in edited time, and "Split at shots". Checked by
 * lib/edit/__checks__/smart-tools.check.mjs.
 *
 * The server answers in each source's own seconds and word numbers (backend
 * services/editCleanup.ts, services/editShots.ts). Here they move to where
 * that source sits on the source axis (doc.ts SOURCE_STRIDE) and to where its
 * words sit in the combined word list (captions/takeWords.ts combineWords).
 * From there every suggestion is an ordinary cut of SOURCE time
 * (lib/edit/cleanup.ts), so cuts made earlier, clips played in another order
 * and clips at another speed are all taken care of by doc.ts.
 */

import { round3, sourceToEdited, spans, splitAt, type EditDoc, type EditSourceRef } from './doc';
import { isFreeze } from './clipTime';
import type { FillerSuggestion, SilenceSuggestion } from './cleanup';
import type { TextWord } from './text';

export type BoringState = 'ready' | 'preparing' | 'none';
/** One source's suggestions as the server sends them, in its own seconds. */
export interface SourceFound {
  fillers: FillerSuggestion[]; silences: SilenceSuggestion[]; boring?: SilenceSuggestion[]; boringState?: BoringState;
  fillersSupported?: boolean; silencesSupported?: boolean;
}
/** Where a source's words start in the combined list (captions/takeWords.ts WordPart). */
export interface WordPartRef { id: string; from: number; count: number }
/** Everything placed on the source axis. */
export interface PlacedFound {
  fillers: FillerSuggestion[]; silences: SilenceSuggestion[]; boring: SilenceSuggestion[];
  fillersSupported: boolean; silencesSupported: boolean; boringState: BoringState;
}

const EPS = 0.0005;
/** A word placed from the server must start here, within this, or the word lists differ (a transcript changed since): left out. */
const WORD_MATCH_SEC = 0.011;

interface Slot { id: string; at: number; dur: number }

function moveFillers(list: ReadonlyArray<FillerSuggestion>, slot: Slot, k: number, part: WordPartRef | undefined, words: ReadonlyArray<TextWord>): FillerSuggestion[] {
  if (!part) return [];
  return list.flatMap((f) => {
    const wordIndex = part.from + f.wordIndex;
    const start = round3(f.start + slot.at);
    const w = words[wordIndex];
    if (f.wordIndex + (f.wordCount ?? 1) > part.count || !w || Math.abs(w.start - start) > WORD_MATCH_SEC) return [];
    return [{ ...f, id: `${k}:${f.id}`, wordIndex, start, end: round3(f.end + slot.at) }];
  });
}

function moveQuiet(list: ReadonlyArray<SilenceSuggestion>, slot: Slot, k: number): SilenceSuggestion[] {
  return list.map((s) => ({
    ...s, id: `${k}:${s.id}`,
    start: round3(s.start + slot.at), end: round3(s.end + slot.at), cutStart: round3(s.cutStart + slot.at), cutEnd: round3(s.cutEnd + slot.at),
    edgeStart: s.start <= 0.01, edgeEnd: s.end >= slot.dur - 0.01,
  }));
}

const boringRank: Record<BoringState, number> = { none: 0, ready: 1, preparing: 2 };

/**
 * The take's suggestions and each added source's, on the source axis, in
 * source-axis order. `refs` are doc.sources; an added source not in them
 * (removed from the edit since) is left out. `parts` and `words` are the
 * combined word list the transcript panel shows.
 */
export function placeFound(main: SourceFound, added: ReadonlyArray<SourceFound & { id: string }>, opts: {
  mainId: string; duration: number; refs: ReadonlyArray<EditSourceRef>; parts: ReadonlyArray<WordPartRef>; words: ReadonlyArray<TextWord>;
}): PlacedFound {
  const out: PlacedFound = { fillers: [], silences: [], boring: [], fillersSupported: false, silencesSupported: false, boringState: 'none' };
  const all: Array<{ found: SourceFound; slot: Slot }> = [{ found: main, slot: { id: opts.mainId, at: 0, dur: opts.duration } }];
  for (const a of added) {
    const ref = opts.refs.find((r) => r.id === a.id);
    if (ref) all.push({ found: a, slot: { id: a.id, at: ref.at, dur: ref.dur } });
  }
  all.forEach(({ found, slot }, k) => {
    const part = opts.parts.find((p) => p.id === slot.id);
    out.fillers.push(...moveFillers(found.fillers, slot, k, part, opts.words));
    out.silences.push(...moveQuiet(found.silences, slot, k));
    out.boring.push(...moveQuiet(found.boring ?? [], slot, k));
    out.fillersSupported ||= found.fillersSupported !== false;
    out.silencesSupported ||= found.silencesSupported !== false;
    const state = found.boringState ?? 'none';
    if (boringRank[state] > boringRank[out.boringState]) out.boringState = state;
  });
  const byStart = (a: { start: number }, b: { start: number }) => a.start - b.start;
  out.fillers.sort(byStart);
  out.silences.sort(byStart);
  out.boring.sort(byStart);
  return out;
}

/** Shot changes of each source, in its own seconds; `null` is the edit's own take. */
export type ShotMap = ReadonlyMap<string | null, ReadonlyArray<number>>;

/** Closer than this to where two clips already meet, a shot change is that join (nothing to split). */
const NEAR_JOIN_SEC = 1 / 30 + EPS;

/**
 * Where the edit shows a shot change, in EDITED seconds, in order: each
 * source's changes at its place on the source axis, then through the clips.
 * Changes in parts that were cut, inside freeze frames, or on a join that is
 * already there are left out.
 */
export function shotTicks(doc: EditDoc, shots: ShotMap): number[] {
  const joins = spans(doc).map((s) => s.from);
  const out: number[] = [];
  for (const [id, cuts] of shots) {
    const at = id === null ? 0 : doc.sources?.find((s) => s.id === id)?.at;
    if (at === undefined) continue;
    for (const t of cuts) {
      const edited = sourceToEdited(doc, at + t);
      if (edited === null || joins.some((j) => Math.abs(j - edited) < NEAR_JOIN_SEC)) continue;
      out.push(edited);
    }
  }
  return Array.from(new Set(out)).sort((a, b) => a - b);
}

/** The shot changes inside an edited stretch, edges left out. */
export const ticksIn = (ticks: ReadonlyArray<number>, from: number, to: number): number[] => ticks.filter((t) => t > from + EPS && t < to - EPS);

/**
 * The clips under `from..to` (EDITED seconds) split at every shot change
 * inside, as one change. Null when there is nothing to split. Splitting does
 * not move anything in edited time, so each split is made where it was shown.
 */
export function splitAtShots(doc: EditDoc, ticks: ReadonlyArray<number>, from: number, to: number): { doc: EditDoc; count: number } | null {
  let next = doc;
  let count = 0;
  for (const t of ticksIn(ticks, from, to)) {
    const hit = spans(next).find((s) => t > s.from + EPS && t < s.to - EPS);
    if (!hit || isFreeze(hit.clip)) continue;
    const made = splitAt(next, t);
    if (!made) continue;
    next = made;
    count++;
  }
  return count > 0 ? { doc: next, count } : null;
}
