'use client';

import { useMemo } from 'react';
import { BookOpen, Plus } from 'lucide-react';
import { BRAND_FONTS_CSS } from '@/lib/stage/brand';
import { canvasOf } from '@/lib/edit/layout';
import { matchSpeakers, talksFromWords } from '@/lib/edit/follow';
import { buildTitle, TITLE_TEMPLATES, type TitleTemplate } from '@/lib/edit/titles';
import { BTN_SECONDARY, CARD_PICK, FOCUS, LIST_CARD } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { useTakeWords, wordsOf } from '../captions/takeWords';
import { useEditorKit, type EditorKit } from '../overlays/kit';
import { OverlayLayer } from '../overlays/OverlayStage';
import { addAllChapterCards, addPersonTitle, addTemplate, type TitleContext } from './ops';

/**
 * Titles: a few templates drawn in the person's brand kit, and the two
 * things a podcast edit needs most filled from the take itself.
 *
 * Reference: Riverside's speaker name-and-title templates (brand kit applied,
 * fill each person) and iMovie's Titles browser (a small gallery of live
 * thumbnails). Deliberately not Clipchamp's or CapCut's long style libraries,
 * and not iMovie's fixed positions: what is added is an ordinary added
 * source, edited, moved and timed like any other (Descript users' request:
 * "these templates are a part of every other editor and they are editable").
 * People and chapters come first because they save the typing: one click puts
 * a person's name on screen when they start talking.
 */

const H3 = 'px-1 text-[12px] font-semibold';
const HINT = 'px-1 text-[12px] leading-snug text-[#6B6F76]';
const SAMPLE = { lower: { title: 'Ana Ruiz', subtitle: 'Founder, Northwind' }, quote: { title: 'The best ideas are simple.', subtitle: 'Ana Ruiz' } } as const;

/** A live picture of a template in this edit's brand and canvas. */
function Thumb({ t, kit, format }: { t: TitleTemplate; kit: EditorKit; format: Editor['store']['doc']['format'] }) {
  const canvas = canvasOf(format);
  const fill = t.look === 'lower' ? SAMPLE.lower : t.look === 'quote' ? SAMPLE.quote : {};
  const layer = buildTitle(t.look, format, fill);
  return (
    <div className="relative mx-auto overflow-hidden rounded-[10px] bg-[#3A3D42]" style={{ aspectRatio: `${canvas.w} / ${canvas.h}`, width: format === 'portrait' ? '48%' : format === 'square' ? '72%' : '100%', containerType: 'inline-size' }} aria-hidden>
      <div className="absolute inset-x-[30%] bottom-0 top-[22%] rounded-t-full bg-[#55595F]" />
      <OverlayLayer layer={layer} tenths={0} brand={kit.brand} scenes={[]} format={format} mode="live" />
    </div>
  );
}

function People({ editor, ctx }: { editor: Editor; ctx: TitleContext }) {
  const people = editor.source.people;
  if (people.length === 0) return null;
  return (
    <section className="space-y-1.5">
      <h3 className={H3}>Name someone</h3>
      <ul aria-label="People in this take" className={`${LIST_CARD} overflow-hidden !rounded-[16px]`}>
        {people.map((p) => (
          <li key={p.id}>
            <button type="button" data-testid="title-person" onClick={() => addPersonTitle(editor, p, ctx)} className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] hover:bg-[#F6F7F8] ${FOCUS}`}>
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#F1F2F4] text-[11px] font-semibold">{p.name.slice(0, 1).toUpperCase()}</span>
              <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
              <span className="shrink-0 text-[12px] text-[#6B6F76]">{p.host ? 'Host' : 'Guest'}</span>
              <Plus size={14} aria-hidden className="shrink-0" />
            </button>
          </li>
        ))}
      </ul>
      <p className={HINT}>Adds a lower third with their name when they next talk. Type their role in its settings.</p>
    </section>
  );
}

function Chapters({ editor }: { editor: Editor }) {
  const count = editor.pins.filter((p) => p.kind === 'chapter').length;
  return (
    <section className="space-y-1.5">
      <h3 className={H3}>Chapters</h3>
      <button type="button" data-testid="title-chapters" disabled={count === 0} onClick={() => addAllChapterCards(editor)} className={`${BTN_SECONDARY} w-full !text-[13px] disabled:border-[#C9CDD2] disabled:text-[#9AA0A8]`}>
        <BookOpen size={14} aria-hidden /> {count ? `Add chapter cards (${count})` : 'Add chapter cards'}
      </button>
      <p className={HINT}>{count ? 'A card at the start of each chapter that is still in the edit.' : 'This take has no chapters yet. Make them under the take in the Library.'}</p>
    </section>
  );
}

export function TitlesPanel({ editor }: { editor: Editor }) {
  const kit = useEditorKit();
  const { source, store } = editor;
  const load = useTakeWords(source.recordingId);
  const words = wordsOf(load);
  const talks = useMemo(() => {
    // People are matched by the stored speaker label, not a name the owner gave it in the transcript.
    const spoken = words.map((w) => ({ start: w.start, end: w.end, speaker: w.speakerId ?? w.speaker }));
    const speakers = Array.from(new Set(spoken.map((w) => w.speaker).filter((s): s is string => Boolean(s))));
    return talksFromWords(spoken, matchSpeakers(speakers, source.people));
  }, [words, source.people]);
  const ctx: TitleContext = { words, talks };
  return (
    <div className="space-y-4 p-3" data-testid="titles-panel">
      <link rel="stylesheet" href={BRAND_FONTS_CSS} />
      <p className={HINT}>In your brand: colours, fonts and logo from {kit.brand.name ? `“${kit.brand.name}”` : 'your brand kit'}. Everything added stays editable in Added.</p>
      <People editor={editor} ctx={ctx} />
      <section className="space-y-1.5">
        <h3 className={H3}>Templates</h3>
        <div className="grid grid-cols-2 gap-2">
          {TITLE_TEMPLATES.map((t) => (
            <button key={t.look} type="button" data-testid="title-template" data-look={t.look} onClick={() => addTemplate(editor, t.look, ctx)} className={`${CARD_PICK} flex flex-col gap-1.5 text-left`}>
              <Thumb t={t} kit={kit} format={store.doc.format} />
              <span className="px-0.5 text-[13px] font-semibold leading-tight">{t.label}</span>
              <span className="px-0.5 text-[11px] leading-tight text-[#6B6F76]">{t.hint}</span>
            </button>
          ))}
        </div>
      </section>
      <Chapters editor={editor} />
    </div>
  );
}
