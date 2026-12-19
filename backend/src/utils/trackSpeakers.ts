/**
 * Who said each word (tracker ai-diarization). Pure.
 *
 * Tracks first: when each person has their own microphone track, the track
 * IS the speaker label, exactly, with no model guessing (Riverside, Descript
 * and Zencastr all transcribe per track). Only mixed audio (one uploaded
 * file, the program mix) is left to the speech-to-text provider's own
 * speaker labels ("Speaker 1", "Speaker 2"), which the owner names later.
 *
 * The one thing tracks get wrong is bleed: without headphones, a person's
 * microphone also hears the other person, so the same words come back from
 * two tracks, the copy attributed to the wrong person. `mergeTrackWords`
 * drops the copy: a word said in two tracks at the same moment (same text
 * within BLEED_SEC) is kept where it was heard clearest, judged by how much
 * clearer (speech-to-text confidence) each track heard the matched words
 * around it, the nearest counting most (a single word's confidence is noisy;
 * a stretch of bleed is consistently less clear).
 */

export interface TrackWord { start: number; end: number; text: string; confidence?: number; speaker?: string }
export interface TrackPart<W extends TrackWord = TrackWord> { speaker: string; words: W[] }

export const BLEED_SEC = 0.35;
/** Matched words within this many seconds either side are judged together, weighted by nearness (NEAR_SEC). */
const JUDGE_SEC = 2.5;
const NEAR_SEC = 0.9;
/** A word without a twin is bleed only when this much less clear than the other person's words at that moment. */
const CLEARER_BY = 0.05;
/** ...or, whatever its neighbours did, when this much less clear (a misheard first word of the other's turn). */
const MUCH_FAINTER = 0.2;

const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

interface Tagged<W> { w: W; part: number; key: string; twin: number; conf: number }

/** Index of the first word starting at or after `t`. */
function from(list: ReadonlyArray<{ w: TrackWord }>, t: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].w.start < t) lo = mid + 1; else hi = mid; }
  return lo;
}

/** For each word, the index (in `all`) of the same word said at the same moment in another track, else -1. */
function findTwins<W extends TrackWord>(all: Tagged<W>[]): void {
  for (let i = 0; i < all.length; i++) {
    const a = all[i];
    if (!a.key || a.twin >= 0) continue;
    let best = -1;
    let gap = BLEED_SEC;
    for (let j = from(all, a.w.start - BLEED_SEC); j < all.length && all[j].w.start <= a.w.start + BLEED_SEC; j++) {
      const b = all[j];
      if (j === i || b.part === a.part || b.twin >= 0 || b.key !== a.key) continue;
      const d = Math.abs(b.w.start - a.w.start);
      if (d <= gap) { best = j; gap = d; }
    }
    if (best >= 0) { a.twin = best; all[best].twin = i; }
  }
}

/** Nearby words count less the further away they are (a turn edge mixes both people within a couple of seconds). */
const nearness = (dt: number) => Math.exp(-((dt / NEAR_SEC) ** 2));

/**
 * How much clearer word i's track heard the twins around it than the other
 * track did: the weighted mean of (confidence here - confidence of the twin)
 * over pairs between the same two tracks, word i's own pair counting most.
 * Above 0: word i is where it was said; below: it is the other's bleed.
 */
function clearerHere<W extends TrackWord>(all: Tagged<W>[], i: number): number {
  const a = all[i];
  const otherPart = all[a.twin].part;
  let sum = 0;
  let weight = 0;
  for (let k = from(all, a.w.start - JUDGE_SEC); k < all.length && all[k].w.start <= a.w.start + JUDGE_SEC; k++) {
    const b = all[k];
    if (b.part !== a.part || b.twin < 0 || all[b.twin].part !== otherPart) continue;
    const wgt = nearness(b.w.start - a.w.start);
    sum += wgt * (b.conf - all[b.twin].conf);
    weight += wgt;
  }
  return weight ? sum / weight : a.conf - all[a.twin].conf;
}

/** Words of every track in time order, each labelled with its track's person, bleed copies removed. */
export function mergeTrackWords<W extends TrackWord>(parts: ReadonlyArray<TrackPart<W>>): W[] {
  const all: Tagged<W>[] = parts
    .flatMap((p, part) => p.words.map((w) => ({ w: { ...w, speaker: p.speaker }, part, key: norm(w.text), twin: -1, conf: typeof w.confidence === 'number' ? w.confidence : 0.8 })))
    .sort((a, b) => a.w.start - b.w.start || a.w.end - b.w.end || a.part - b.part);
  findTwins(all);
  const drop = new Set<number>();
  for (let i = 0; i < all.length; i++) {
    const j = all[i].twin;
    if (j < i) continue;
    const d = clearerHere(all, i);
    drop.add(d > 0 || (d === 0 && all[i].conf >= all[j].conf) ? j : i);
  }
  dropMisheard(all, drop);
  return all.filter((_, i) => !drop.has(i)).map((t) => t.w);
}

/**
 * Bleed is sometimes misheard ("loaves" as "loaf"), so it has no twin to lose
 * to. A word with no twin is bleed too when most of its own track's matched
 * words around it lost to another track, and it was heard less clearly than
 * the words another track kept at that moment (someone else was speaking).
 */
function dropMisheard<W extends TrackWord>(all: Tagged<W>[], drop: Set<number>): void {
  const lone: number[] = [];
  for (let i = 0; i < all.length; i++) {
    if (all[i].twin >= 0) continue;
    const a = all[i];
    let lost = 0;
    let matched = 0;
    let otherConf = 0;
    let others = 0;
    for (let j = from(all, a.w.start - JUDGE_SEC); j < all.length && all[j].w.start <= a.w.start + JUDGE_SEC; j++) {
      const b = all[j];
      if (b.part === a.part && b.twin >= 0) { const wgt = nearness(b.w.start - a.w.start); matched += wgt; if (drop.has(j)) lost += wgt; }
      if (b.part !== a.part && !drop.has(j) && Math.abs(b.w.start - a.w.start) <= 1) { otherConf += b.conf; others++; }
    }
    // Heard less clearly than the person speaking at that moment: their words, picked up by this mic.
    const gap = others > 0 ? otherConf / others - a.conf : 0;
    if ((gap > CLEARER_BY && matched > 0.5 && lost / matched >= 0.6) || gap > MUCH_FAINTER) lone.push(i);
  }
  for (const i of lone) drop.add(i);
}

export interface VoiceTrack { participantId: string; sourceType?: string; sourceId?: string }

/**
 * Whether a take's voices can come from the tracks: every voice track is one
 * person's own (a studio mic or camera, or a file named for a person in a
 * multitrack import). A program mix or a plain uploaded file holds everyone,
 * so the take is mixed audio and the provider's speaker labels are used.
 */
export function voicesAreOwnTracks(tracks: ReadonlyArray<VoiceTrack>): boolean {
  if (!tracks.length) return false;
  return tracks.every((t) => t.sourceType !== 'program' && !(t.sourceId ?? '').startsWith('upload-') && !(t.sourceId ?? '').startsWith('import-'));
}
