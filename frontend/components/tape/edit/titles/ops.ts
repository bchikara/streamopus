import type { SourcePerson } from '@/lib/edit/api';
import { editedToSource, round3 } from '@/lib/edit/doc';
import type { Talk } from '@/lib/edit/follow';
import { timecode } from '@/lib/edit/timeline';
import { addChapterCards, endAt, openingAt, openingWords, placeTitle, roleFor, sentenceAt, whenSpeaking } from '@/lib/edit/titleFill';
import { buildTitle, templateOf, type TitleFill, type TitleLook } from '@/lib/edit/titles';
import type { TakeWord } from '../captions/takeWords';
import type { Editor } from '../editor';
import { ADDED_PANEL } from '../overlays/ops';

/**
 * Commands of the Titles panel. Each is one named undo step and ends with
 * the new title picked and its settings open (Added panel), so the next thing
 * the person does is type: Riverside's "pick a speaker template, fill each
 * name" in one click instead of two screens.
 */

export const TITLES_PANEL = 'titles';

/** What the panel knows about the take for filling titles. */
export interface TitleContext { words: ReadonlyArray<TakeWord>; talks: ReadonlyArray<Talk> }

function place(editor: Editor, look: TitleLook, fill: TitleFill, edited: number, label: string): void {
  const { store, source } = editor;
  const made = placeTitle(store.doc, buildTitle(look, store.doc.format, fill), edited, source.duration);
  store.commit(made.doc, `Added ${label}`);
  store.say(`Added ${label} at ${timecode(edited)}`);
  editor.select({ kind: 'overlay', id: made.id });
  editor.show(ADDED_PANEL);
  if (Math.abs(editor.player.time - edited) > 0.05) editor.player.seek(round3(edited + Math.min(1, templateOf(look).sec / 2)));
}

/** The chapter the playhead is in (its title and number), for a single chapter card. */
function chapterAt(editor: Editor, source: number): TitleFill {
  const chapters = editor.pins.filter((p) => p.kind === 'chapter').sort((a, b) => a.at - b.at);
  const i = chapters.reduce((hit, c, n) => (c.at <= source + 0.001 ? n : hit), -1);
  return i < 0 ? {} : { title: chapters[i].label, text: `Chapter ${i + 1}` };
}

/** A template from the gallery: each lands where that kind of title belongs, filled from the take. */
export function addTemplate(editor: Editor, look: TitleLook, ctx: TitleContext): void {
  const { store, source, player } = editor;
  const label = templateOf(look).label.toLowerCase();
  const here = editedToSource(store.doc, player.time);
  const inTake = here < source.duration;
  if (look === 'opening') return place(editor, look, openingWords(source.show, source.title), openingAt(), 'an opening title');
  if (look === 'end') return place(editor, look, {}, endAt(store.doc), 'an end card');
  if (look === 'chapter') return place(editor, look, inTake ? chapterAt(editor, here) : {}, player.time, 'a chapter card');
  if (look === 'quote') {
    const said = inTake ? sentenceAt(ctx.words, here) : null;
    return place(editor, look, said ? { title: said.text, subtitle: said.speaker ? `${said.speaker}` : '' } : {}, player.time, 'a quote');
  }
  return place(editor, look, {}, player.time, `a ${label}`);
}

/** A lower third with a person's name (and the role typed for them before, or Host / Guest), when they talk. */
export function addPersonTitle(editor: Editor, person: SourcePerson, ctx: TitleContext): void {
  const { store, player } = editor;
  const role = roleFor(store.doc, person.id) ?? (person.host ? 'Host' : 'Guest');
  const at = whenSpeaking(store.doc, ctx.talks, person.id, player.time);
  place(editor, 'lower', { title: person.name, subtitle: role, person: person.id }, at, `${person.name}'s name`);
}

/** A card at the start of every chapter of the take that is kept and has none yet. */
export function addAllChapterCards(editor: Editor): void {
  const { store, source } = editor;
  const chapters = editor.pins.filter((p) => p.kind === 'chapter').map((p) => ({ at: p.at, label: p.label }));
  const made = addChapterCards(store.doc, chapters, source.duration);
  if (made.added === 0) { store.say(chapters.length ? 'Every kept chapter already has a card.' : 'This take has no chapters yet.'); return; }
  store.commit(made.doc, `Added ${made.added} chapter card${made.added === 1 ? '' : 's'}`);
  store.say(`Added ${made.added} chapter card${made.added === 1 ? '' : 's'}`);
}
