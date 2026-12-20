'use client';

import { useCallback, useEffect, useState } from 'react';
import { Quote } from 'lucide-react';
import { listCards, loadSuggestions, type QuoteCardView, type QuoteDraft, type QuoteSuggest } from '@/lib/quotes/quotes';
import { BTN_SECONDARY, INPUT } from '../ui';
import type { SessionTake } from './data';
import { QuotePicker, type PickedLine } from './QuotePicker';
import { QuoteDesigner } from './QuoteDesigner';
import { QuoteCardRow } from './QuoteCardRow';

/**
 * Quote cards in the Moments tab, next to clips and audiograms: a shareable
 * picture (and optionally a short video) of one line said in the take.
 * "Make a quote card" opens in place (no dialog): pick the line from Cue's
 * suggestions or any sentence, then design the card with a live preview and
 * save it. Saved cards list below with their downloads (Headliner and
 * Descript keep quote cards with the episode's other share assets).
 */

type Maker =
  | { step: 'closed' }
  | { step: 'loading'; takeId: string }
  | { step: 'pick'; takeId: string; data: QuoteSuggest }
  | { step: 'design'; takeId: string; data: QuoteSuggest; start: QuoteDraft; cardId?: string };

export function draftFrom(takeId: string, data: QuoteSuggest, line: PickedLine): QuoteDraft {
  const photo = Boolean(line.speaker && data.photos[line.speaker]);
  return {
    recordingId: takeId, startSec: line.startSec, endSec: line.endSec, text: line.text.replace(/^[\s"“]+|[\s"”]+$/g, ''),
    speaker: line.speaker, show: data.defaults.show, style: { ...data.defaults.style, picture: photo ? 'speaker' : 'none' },
  };
}

function useCards(takeIds: string[]) {
  const [cards, setCards] = useState<QuoteCardView[]>([]);
  const [failed, setFailed] = useState('');
  const key = takeIds.join(',');
  useEffect(() => {
    let live = true;
    void listCards(key ? key.split(',') : []).then((r) => {
      if (!live) return;
      if (typeof r === 'string') setFailed(r); else { setCards(r); setFailed(''); }
    });
    return () => { live = false; };
  }, [key]);
  const put = useCallback((c: QuoteCardView) => setCards((all) => (all.some((x) => x.id === c.id) ? all.map((x) => (x.id === c.id ? c : x)) : [c, ...all])), []);
  const drop = useCallback((id: string) => setCards((all) => all.filter((x) => x.id !== id)), []);
  return { cards, failed, put, drop };
}

export function QuoteCards({ takes }: { takes: SessionTake[] }) {
  const { cards, failed, put, drop } = useCards(takes.map((t) => t.id));
  const [take, setTake] = useState(takes[0]?.id ?? '');
  const [maker, setMaker] = useState<Maker>({ step: 'closed' });
  const [note, setNote] = useState('');
  const takeNo = (id: string) => takes.findIndex((t) => t.id === id) + 1;
  const open = async (takeId: string) => {
    setNote('');
    setMaker({ step: 'loading', takeId });
    const data = await loadSuggestions(takeId);
    if (typeof data === 'string') { setNote(data); setMaker({ step: 'closed' }); return; }
    if (!data.transcript) { setNote('This take has no transcript yet. Quote cards are made from it.'); setMaker({ step: 'closed' }); return; }
    setMaker({ step: 'pick', takeId, data });
  };
  const edit = async (c: QuoteCardView) => {
    setNote('');
    const data = await loadSuggestions(c.recordingId);
    if (typeof data === 'string') { setNote(data); return; }
    const { id: cardId, recordingId, startSec, endSec, text, speaker, show, style } = c;
    setMaker({ step: 'design', takeId: recordingId, data, cardId, start: { recordingId, startSec, endSec, text, speaker, show, style } });
  };
  if (!takes.length) return null;
  return (
    <section className="mt-10" aria-labelledby="quote-cards-title" data-testid="quote-cards">
      <h2 id="quote-cards-title" className="font-tape-display text-[22px]">Quote cards</h2>
      <p className="mt-1 text-[15px] text-[#4A4E55]">A picture of one line from the take, in your brand, sized for each platform.</p>
      {maker.step === 'closed' || maker.step === 'loading' ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {takes.length > 1 && (
            <select aria-label="Take for the quote card" value={take} onChange={(e) => setTake(e.target.value)} className={`${INPUT} !w-auto !py-1.5`}>
              {takes.map((t, i) => <option key={t.id} value={t.id}>Take {i + 1}</option>)}
            </select>
          )}
          <button type="button" onClick={() => { void open(take || takes[0].id); }} disabled={maker.step === 'loading'} className={BTN_SECONDARY} data-testid="quote-start">
            <Quote size={14} aria-hidden /> {maker.step === 'loading' ? 'Finding quotes…' : 'Make a quote card'}
          </button>
          <span className="text-[13px] text-[#4A4E55]" role="status">{note}</span>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {maker.step === 'pick' && <>
            <QuotePicker
              recordingId={maker.takeId} suggestions={maker.data.suggestions} sentences={maker.data.sentences} ai={maker.data.ai}
              onPick={(line) => setMaker({ step: 'design', takeId: maker.takeId, data: maker.data, start: draftFrom(maker.takeId, maker.data, line) })}
            />
            <button type="button" onClick={() => setMaker({ step: 'closed' })} className={BTN_SECONDARY}>Cancel</button>
          </>}
          {maker.step === 'design' && (
            <QuoteDesigner
              key={maker.cardId ?? `${maker.start.startSec}`} start={maker.start} defaults={maker.data.defaults} photos={maker.data.photos} cardId={maker.cardId}
              onSaved={(c) => { put(c); setMaker({ step: 'closed' }); }} onCancel={() => setMaker({ step: 'closed' })}
            />
          )}
        </div>
      )}
      {failed && <p className="mt-4 text-[14px] text-[#4A4E55]">{failed}</p>}
      {cards.length > 0 && (
        <ul className="mt-5 space-y-2">
          {cards.map((c) => <QuoteCardRow key={c.id} card={c} takeNo={takeNo(c.recordingId)} onCard={put} onEdit={() => { void edit(c); }} onDeleted={() => drop(c.id)} />)}
        </ul>
      )}
    </section>
  );
}
