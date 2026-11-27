/**
 * Keyword search across a person's meetings (GET /api/meetings/search). Each
 * hit is one transcript line with its time, so the result opens the meeting
 * at that moment. Pure: utils/__checks__/meeting-search.check.ts.
 *
 * Ranking: share of the query's words found in the line (prefix match, so
 * "launch" finds "launching"), a bonus when the words appear together as
 * typed, a small bonus for the meeting's name matching, newest meeting first
 * on ties. At most a few hits per meeting so one long meeting cannot fill
 * the page.
 */

export interface SearchLine { id: string; name: string; startMs: number; text: string }
export interface SearchMeeting { id: string; name: string; startedAt: Date; lines: ReadonlyArray<SearchLine> }
export interface SearchHit { lineId: string; startMs: number; speaker: string; text: string; score: number }
export interface MeetingHits { meetingId: string; name: string; startedAt: Date; score: number; hits: SearchHit[] }

const QUERY_STOP = new Set(('a an the and or of in on at to for with by is are was were be it this that what who when where why how did do does '
  + 'we i you they our my about from as any all have has had').split(' '));

export const PER_MEETING = 3;
export const MAX_MEETINGS = 20;
export const MAX_QUERY = 200;

export function fold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** The words that count in a query; stop words drop unless they are all there is. */
export function queryTerms(q: string): string[] {
  const all = fold(q.slice(0, MAX_QUERY)).match(/[a-z0-9][a-z0-9'-]*/g) ?? [];
  const kept = all.filter((w) => !QUERY_STOP.has(w));
  return [...new Set(kept.length ? kept : all)].slice(0, 12);
}

const tokens = (s: string): string[] => fold(s).match(/[a-z0-9][a-z0-9'-]*/g) ?? [];

/** 0 when no query word is in the line; else 0..~1.5. */
export function lineScore(text: string, speaker: string, terms: ReadonlyArray<string>, phrase: string): number {
  if (!terms.length) return 0;
  const words = tokens(`${speaker} ${text}`);
  const found = terms.filter((t) => words.some((w) => w.startsWith(t))).length;
  if (!found) return 0;
  const together = phrase.includes(' ') && fold(text).includes(phrase) ? 0.5 : 0;
  return found / terms.length + together;
}

export function searchMeetings(meetings: ReadonlyArray<SearchMeeting>, q: string): MeetingHits[] {
  const terms = queryTerms(q);
  if (!terms.length) return [];
  const phrase = fold(q.trim()).replace(/\s+/g, ' ');
  const out: MeetingHits[] = [];
  for (const m of meetings) {
    const nameBonus = lineScore(m.name, '', terms, phrase) > 0 ? 0.1 : 0;
    const hits = m.lines
      .map((l) => ({ lineId: l.id, startMs: l.startMs, speaker: l.name, text: l.text, score: lineScore(l.text, l.name, terms, phrase) }))
      .filter((h) => h.score >= Math.min(1, 0.5 + 0.5 / terms.length) - 1e-9 || (terms.length > 2 && h.score >= 0.6))
      .sort((a, b) => b.score - a.score || a.startMs - b.startMs)
      .slice(0, PER_MEETING);
    if (!hits.length) continue;
    out.push({ meetingId: m.id, name: m.name, startedAt: m.startedAt, score: hits[0].score + nameBonus, hits });
  }
  return out
    .sort((a, b) => b.score - a.score || new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
    .slice(0, MAX_MEETINGS);
}

/** A regex for Mongo's first pass: lines holding any query word (escaped), case-insensitive. */
export function prefilterPattern(terms: ReadonlyArray<string>): string {
  return terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
}
