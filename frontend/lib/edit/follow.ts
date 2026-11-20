/**
 * Follow the speaker: turns "who is talking when" into ordinary layout
 * sections (Riverside's Smart layouts, Descript's automatic multicam; the
 * most asked-for layout feature in docs/editor/EDITOR_RESEARCH.txt section 3).
 * Who is talking comes from the transcript's speaker on each word, or from
 * each person's own waveform when there is no transcript or a name does not
 * match anyone.
 *
 * The switching follows what a live director does:
 *   - a shot is held for at least `minShot` seconds;
 *   - a short interjection ("yeah", "right") does not take the picture;
 *   - when people talk over each other, or trade lines faster than a shot can
 *     be held, everyone is shown;
 *   - the cut lands a moment before the first word, never on it.
 * The result is plain entries for `doc.layouts`, so each one can be changed by
 * hand afterwards.
 * Checked by lib/edit/__checks__/follow.check.mjs.
 */

import type { EditLayout, LayoutKind } from './doc';

export interface SpokenWord { start: number; end: number; speaker?: string }
/** One stretch of one person talking (SOURCE seconds). */
export interface Talk { person: string; start: number; end: number; words: number }
export interface FollowOptions {
  /** How the person talking is shown. */
  style: Extract<LayoutKind, 'solo' | 'speaker' | 'pip'>;
  /** The shortest a shot is held, seconds. */
  minShot: number;
  /** How long before the first word the cut lands, seconds. */
  lead: number;
  /** The most sections to make (an edit holds 500). */
  max: number;
}
export const FOLLOW_DEFAULTS: FollowOptions = { style: 'solo', minShot: 2.5, lead: 0.25, max: 480 };

/** Words this close together are one stretch of talk. */
const PHRASE_GAP_SEC = 0.7;
/** Talk shorter than this, or of one or two words, is an interjection when someone else has the floor. */
const INTERJECTION_SEC = 1;
const INTERJECTION_WORDS = 2;
/** How near someone else's talk must be for a short remark to count as an interjection. */
const NEARBY_SEC = 1.5;
/** Talk at least this long is someone holding the floor; shorter lines traded back and forth are an exchange. */
const FLOOR_SEC = 2;
/** People talking over each other for less than this is not worth showing everyone for. */
const OVERLAP_SEC = 1.2;
const BOTH = '*';

const tidyName = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Which person each transcript speaker is, by name. The server names two
 * people with the same name "Sam" and "Sam 2", in the order of the take's
 * people; a first name alone matches when only one person has it. Speakers
 * that match nobody are left out.
 */
export function matchSpeakers(speakers: ReadonlyArray<string>, people: ReadonlyArray<{ id: string; name: string }>): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  const take = (speaker: string, person?: { id: string }) => { if (person && !used.has(person.id) && !out.has(speaker)) { out.set(speaker, person.id); used.add(person.id); } };
  for (const s of speakers) {
    const name = tidyName(s);
    const numbered = /^(.*) (\d+)$/.exec(name);
    take(s, people.find((p) => tidyName(p.name) === name && !used.has(p.id)));
    if (numbered) take(s, people.filter((p) => tidyName(p.name) === numbered[1])[Number(numbered[2]) - 1]);
  }
  for (const s of speakers) {
    if (out.has(s)) continue;
    const first = tidyName(s).split(' ')[0];
    const same = people.filter((p) => !used.has(p.id) && tidyName(p.name).split(' ')[0] === first);
    if (first && same.length === 1) take(s, same[0]);
  }
  return out;
}

/** Stretches of talk from the transcript's words, for the speakers that are known people. */
export function talksFromWords(words: ReadonlyArray<SpokenWord>, who: ReadonlyMap<string, string>): Talk[] {
  const open = new Map<string, Talk>();
  const out: Talk[] = [];
  for (const w of [...words].sort((a, b) => a.start - b.start)) {
    const person = w.speaker === undefined ? undefined : who.get(w.speaker);
    if (!person || !(w.end > w.start)) continue;
    const cur = open.get(person);
    if (cur && w.start - cur.end <= PHRASE_GAP_SEC) { cur.end = Math.max(cur.end, w.end); cur.words++; continue; }
    const talk = { person, start: w.start, end: w.end, words: 1 };
    open.set(person, talk);
    out.push(talk);
  }
  return out.sort((a, b) => a.start - b.start);
}

export interface PersonPeaks { person: string; /** Points a second. */ per: number; /** 0..1, loudest sample in each point. */ peaks: ArrayLike<number> }

function percentile(values: ArrayLike<number>, q: number): number {
  const sorted = Array.from(values).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0;
}

/**
 * Stretches of talk from each person's own waveform. A person counts as
 * talking where their track is well above its own quiet level and is not
 * much quieter, against its own loud level, than someone else's at that
 * moment (the other person's voice leaking into a microphone is quieter
 * there than in their own).
 */
export function talksFromPeaks(tracks: ReadonlyArray<PersonPeaks>): Talk[] {
  const scale = tracks.map((t) => { const quiet = percentile(t.peaks, 0.3); const loud = Math.max(percentile(t.peaks, 0.95), 1e-6); return { quiet, loud, gate: Math.max(0.02, quiet + (loud - quiet) * 0.25) }; });
  const out: Talk[] = [];
  tracks.forEach((t, i) => {
    let cur: Talk | null = null;
    for (let k = 0; k < t.peaks.length; k++) {
      const at = k / t.per;
      const own = t.peaks[k] / scale[i].loud;
      const others = tracks.reduce((top, o, j) => (j === i ? top : Math.max(top, (o.peaks[Math.floor(at * o.per)] ?? 0) / scale[j].loud)), 0);
      if (t.peaks[k] < scale[i].gate || own < others * 0.5) continue;
      if (cur && at - cur.end <= PHRASE_GAP_SEC) cur.end = at + 1 / t.per;
      else { cur = { person: t.person, start: at, end: at + 1 / t.per, words: 0 }; out.push(cur); }
    }
  });
  // A sound shorter than a syllable is a click or a breath; about three words are said a second.
  return out.filter((x) => x.end - x.start >= 0.15).map((x) => ({ ...x, words: Math.max(1, Math.round((x.end - x.start) * 3)) })).sort((a, b) => a.start - b.start);
}

interface Shot { who: string; start: number; end: number; /** It begins because someone started talking (so the cut may lead the word). */ onStart: boolean }

const isLong = (t: Talk) => t.end - t.start >= INTERJECTION_SEC && t.words > INTERJECTION_WORDS;

/**
 * Short remarks made while someone else has the floor are dropped: they do
 * not take the picture. "Has the floor": the other person is talking through
 * the remark, or was just before it and carries on just after. A short line
 * that the other person does not talk on after, or that sits between other
 * short lines (a quick exchange), is kept.
 */
export function withoutInterjections(talks: ReadonlyArray<Talk>): Talk[] {
  const long = talks.filter(isLong);
  const holds = (t: Talk, person: string) => {
    const theirs = long.filter((o) => o.person === person && o.end - o.start >= FLOOR_SEC);
    return theirs.some((o) => o.start <= t.start && o.end > t.start - NEARBY_SEC) && theirs.some((o) => o.end >= t.end && o.start < t.end + NEARBY_SEC);
  };
  const others = (t: Talk) => Array.from(new Set(talks.filter((o) => o.person !== t.person).map((o) => o.person)));
  return talks.filter((t) => isLong(t) || !others(t).some((p) => holds(t, p)));
}

/** Who has the picture when, before any shot length rule: one person, or everyone while people overlap; silence stays on whoever had it. */
function rawShots(talks: ReadonlyArray<Talk>, duration: number): Shot[] {
  const edges = Array.from(new Set([0, duration, ...talks.flatMap((t) => [Math.max(0, t.start), Math.min(duration, t.end)])])).sort((a, b) => a - b);
  const starts = new Set(talks.map((t) => Math.max(0, t.start)));
  const out: Shot[] = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const mid = (edges[i] + edges[i + 1]) / 2;
    const active = Array.from(new Set(talks.filter((t) => t.start <= mid && t.end > mid).map((t) => t.person)));
    const last = out[out.length - 1];
    const who = active.length > 1 ? BOTH : active[0] ?? last?.who;
    if (who === undefined) continue;
    if (last && last.who === who) last.end = edges[i + 1]; else out.push({ who, start: edges[i], end: edges[i + 1], onStart: starts.has(edges[i]) });
  }
  if (out.length) out[0].start = 0;
  return out;
}

function joined(shots: Shot[]): Shot[] {
  const out: Shot[] = [];
  for (const s of shots) { const last = out[out.length - 1]; if (last && last.who === s.who) last.end = s.end; else out.push({ ...s }); }
  return out;
}

const short = (s: Shot, min: number) => s.end - s.start < min;

/** Three or more short shots in a row are a quick exchange: everyone is shown for all of it. */
function exchanges(shots: Shot[], min: number): Shot[] {
  const out: Shot[] = [];
  for (let i = 0; i < shots.length;) {
    let j = i;
    while (j < shots.length && short(shots[j], min)) j++;
    if (j - i >= 3) { out.push({ who: BOTH, start: shots[i].start, end: shots[j - 1].end, onStart: shots[i].onStart }); i = j; } else { out.push(shots[i]); i++; }
  }
  return joined(out);
}

/** Takes a shot out: between two shots of the same person it is skipped, otherwise the shorter neighbour takes its time. */
function absorb(list: Shot[], i: number): Shot[] {
  const prev = list[i - 1];
  const next = list[i + 1];
  if (prev && (!next || prev.who === next.who || prev.end - prev.start <= next.end - next.start)) prev.end = list[i].end; else if (next) next.start = list[i].start;
  return joined(list.filter((_, k) => k !== i));
}

/**
 * A shot of everyone that is shorter than `min` is held a little longer (the
 * shot after it starts later, or the one before ends sooner) when that leaves
 * its neighbour long enough: people who talked over each other stay in the
 * picture together instead of the moment being skipped.
 */
function stretched(shots: Shot[], min: number): Shot[] {
  const list = joined(shots);
  list.forEach((s, i) => {
    if (s.who !== BOTH || !short(s, min)) return;
    const need = min - (s.end - s.start);
    const next = list[i + 1];
    const prev = list[i - 1];
    if (next && next.end - next.start - need >= min) { s.end += need; next.start = s.end; next.onStart = false; } else if (prev && prev.end - prev.start - need >= min) { s.start -= need; prev.end = s.start; s.onStart = false; }
  });
  return list;
}

/** No shot shorter than `min`. */
function held(shots: Shot[], min: number): Shot[] {
  let list = stretched(shots, min);
  for (let i = list.findIndex((s) => short(s, min)); i >= 0 && list.length > 1; i = list.findIndex((s) => short(s, min))) list = absorb(list, i);
  return list;
}

/** No more than `max` shots: the shortest go first. */
function fitted(shots: Shot[], max: number): Shot[] {
  let list = shots;
  while (list.length > Math.max(1, max)) list = absorb(list, list.reduce((best, s, i) => (s.end - s.start < list[best].end - list[best].start ? i : best), 0));
  return list;
}

function shotsFor(talks: ReadonlyArray<Talk>, duration: number, opts: FollowOptions): Shot[] {
  let shots = rawShots(withoutInterjections(talks), duration);
  // People talking over each other only briefly: the picture goes to whoever carries on.
  shots = joined(shots.map((s, i) => (s.who === BOTH && short(s, OVERLAP_SEC) ? { ...s, who: shots[i + 1]?.who ?? shots[i - 1]?.who ?? BOTH } : s)));
  shots = fitted(held(exchanges(shots, opts.minShot), opts.minShot), opts.max);
  // The cut lands before the first word, without making the shot before it too short.
  for (let i = 1; i < shots.length; i++) {
    if (!shots[i].onStart) continue;
    const at = Math.max(shots[i].start - opts.lead, shots[i - 1].start + Math.min(opts.minShot, shots[i - 1].end - shots[i - 1].start));
    shots[i].start = Math.min(shots[i].start, at);
    shots[i - 1].end = shots[i].start;
  }
  return shots;
}

export interface Followed { layouts: EditLayout[]; /** The shots behind them, for checking: `who` is a person id, or "*" for everyone. */ shots: Array<{ who: string; start: number; end: number }> }

/**
 * Layout entries that follow who is talking over the whole take. With more
 * shots than an edit can hold, the shortest are dropped until they fit.
 * Null when nobody is heard talking.
 */
export function followSpeaker(talks: ReadonlyArray<Talk>, duration: number, options: Partial<FollowOptions> = {}): Followed | null {
  const opts = { ...FOLLOW_DEFAULTS, ...options };
  if (talks.length === 0 || duration <= 0) return null;
  const shots = shotsFor(talks, duration, opts);
  if (shots.length === 0) return null;
  const stamp = Date.now().toString(36);
  const layouts = shots.map((s, i): EditLayout => ({ id: `f${stamp}${i.toString(36)}`, at: Math.round(s.start * 1000) / 1000, ...(s.who === BOTH ? { kind: 'grid' } : { kind: opts.style, focus: s.who }) }));
  return { layouts, shots: shots.map(({ who, start, end }) => ({ who, start, end })) };
}
