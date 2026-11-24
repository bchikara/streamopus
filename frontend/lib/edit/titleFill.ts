/**
 * Smart fill for title templates (titles.ts): putting one on the edit with
 * its default motions, a lower third timed to when the person talks, chapter
 * cards from the take's chapters, opening words from the show and take
 * names, and a quote from the sentence at the playhead.
 * Checked by lib/edit/__checks__/titles.check.mjs.
 */

import { round3, sourceToEdited, totalLength, type EditDoc, type EditOverlay } from './doc';
import { addOverlay } from './overlays';
import type { Talk } from './follow';
import type { Layer } from '../stage/scene';
import { buildTitle, isTitle, lookOf, templateOf, type TitleFill } from './titles';

/** Puts a template on the edit at an EDITED time with its default motions. */
export function placeTitle(doc: EditDoc, layer: Layer, edited: number, duration: number, sec?: number): { doc: EditDoc; id: string } {
  const t = templateOf(lookOf(layer));
  const made = addOverlay(doc, layer, edited, sec ?? t.sec, duration);
  const overlays = made.doc.overlays.map((o): EditOverlay => (o.id === made.id ? { ...o, enter: t.enter, ...(t.exit ? { exit: t.exit } : {}) } : o));
  return { doc: { ...made.doc, overlays }, id: made.id };
}

/** Where an opening title goes (the very start) and an end card (its length before the end). */
export const openingAt = (): number => 0;
export const endAt = (doc: EditDoc): number => Math.max(0, round3(totalLength(doc) - templateOf('end').sec));

/** A lower third shows a moment after the person starts talking, not on their first word. */
export const NAME_LEAD_SEC = 0.5;
/** Talk shorter than this is a remark, not the moment to name someone. */
const NAME_MIN_TALK_SEC = 1.5;

/**
 * When to show a person's lower third (EDITED seconds): at the playhead if
 * they are talking there; else when they next talk after it; else their first
 * kept talk; else the playhead. Only talk that is kept in the edit counts.
 */
export function whenSpeaking(doc: EditDoc, talks: ReadonlyArray<Talk>, person: string, playhead: number): number {
  const total = totalLength(doc);
  const own = talks.filter((t) => t.person === person && t.end - t.start >= NAME_MIN_TALK_SEC)
    .map((t) => ({ from: sourceToEdited(doc, t.start), to: sourceToEdited(doc, t.end) }))
    .filter((t): t is { from: number; to: number } => t.from !== null)
    .sort((a, b) => a.from - b.from);
  if (own.some((t) => t.from <= playhead && (t.to ?? t.from) > playhead)) return playhead;
  const next = own.find((t) => t.from >= playhead) ?? own[0];
  return next ? round3(Math.min(Math.max(0, total - 0.5), next.from + NAME_LEAD_SEC)) : playhead;
}

/** The role last typed for this person on a lower third in this edit, so a second one starts the same. */
export function roleFor(doc: EditDoc, person: string): string | null {
  const hit = [...doc.overlays].reverse().find((o) => isTitle(o.layer) && lookOf(o.layer) === 'lower' && o.layer.props.person === person);
  return hit ? String(hit.layer.props.subtitle ?? '') : null;
}

export interface ChapterPin { at: number; label: string }

/**
 * A chapter card at the start of each chapter that is kept in the edit and
 * has no card yet (one within half a second of it). A chapter at the very
 * start is left out when an opening title is already there.
 */
export function addChapterCards(doc: EditDoc, chapters: ReadonlyArray<ChapterPin>, duration: number): { doc: EditDoc; added: number; ids: string[] } {
  let next = doc;
  const ids: string[] = [];
  const sorted = [...chapters].sort((a, b) => a.at - b.at);
  sorted.forEach((c, i) => {
    const edited = sourceToEdited(next, c.at);
    if (edited === null) return;
    const titles = next.overlays.filter((o) => isTitle(o.layer));
    if (titles.some((o) => lookOf(o.layer) === 'chapter' && Math.abs(o.start - c.at) < 0.5)) return;
    if (titles.some((o) => lookOf(o.layer) === 'opening' && o.start <= c.at + 0.5 && o.end > c.at)) return;
    const layer = buildTitle('chapter', doc.format, { title: c.label || `Chapter ${i + 1}`, text: `Chapter ${i + 1}` });
    const made = placeTitle(next, layer, edited, duration);
    next = made.doc;
    ids.push(made.id);
  });
  return { doc: next, added: ids.length, ids };
}

/** The opening title's words: the show name over the take's name. */
export function openingWords(show: string | undefined, take: string): TitleFill {
  const s = (show ?? '').trim();
  const t = take.trim();
  if (s && t && s.toLowerCase() !== t.toLowerCase()) return { title: t, subtitle: s };
  return { title: t || s || 'Episode title', subtitle: '' };
}

/**
 * The sentence being said at a SOURCE time, for a quote: the words between
 * the nearest sentence ends around it (at most 40 words), and who said it.
 */
export function sentenceAt(words: ReadonlyArray<{ start: number; end: number; text: string; speaker?: string }>, source: number): { text: string; speaker?: string } | null {
  if (words.length === 0) return null;
  let at = words.findIndex((w) => w.end > source);
  if (at < 0) at = words.length - 1;
  const ends = (w: { text: string }) => /[.!?]["”’)]?$/.test(w.text.trim());
  let a = at;
  while (a > 0 && !ends(words[a - 1]) && at - a < 25) a--;
  let b = at;
  while (b < words.length - 1 && !ends(words[b]) && b - a < 40) b++;
  const text = words.slice(a, b + 1).map((w) => w.text.trim()).join(' ').replace(/\s+([,.!?;:])/g, '$1').trim();
  return text ? { text, speaker: words[at].speaker } : null;
}
