'use client';

import { useEffect, useRef, useState } from 'react';
import { QUOTE_SIZES, previewCard, saveCard, type QuoteCardView, type QuoteDefaults, type QuoteDraft, type QuoteStyle } from '@/lib/quotes/quotes';
import { BTN_PRIMARY_SM, BTN_SECONDARY } from '../ui';
import { QuoteControls } from './QuoteControls';

/**
 * The card designer: choices on the left, the card on the right, drawn by
 * the server with the same render as the saved PNG (so what you see is the
 * file you get; Canva and Headliner preview live the same way). The preview
 * is redrawn a moment after the last change.
 */

const PREVIEW_DELAY_MS = 350;

/** The card drawn for the current draft; keeps the last good picture while a new one is drawn. */
function usePreview(draft: QuoteDraft): { image: string | null; drawing: boolean; failed: string } {
  const [state, setState] = useState<{ image: string | null; drawing: boolean; failed: string }>({ image: null, drawing: true, failed: '' });
  const asked = useRef(0);
  /** Bumped to ask again when the server was busy drawing another card. */
  const [again, setAgain] = useState(0);
  const key = JSON.stringify(draft);
  useEffect(() => {
    const ask = ++asked.current;
    setState((s) => ({ ...s, drawing: true }));
    const timer = window.setTimeout(() => {
      void (async () => {
        const r = await previewCard(JSON.parse(key) as QuoteDraft);
        if (ask !== asked.current) return;
        if (typeof r === 'string') setState((s) => ({ ...s, drawing: false, failed: r }));
        else if ('busy' in r) window.setTimeout(() => { if (ask === asked.current) setAgain((n) => n + 1); }, 600);
        else setState({ image: r.image, drawing: false, failed: '' });
      })();
    }, PREVIEW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [key, again]);
  return state;
}

interface Props {
  start: QuoteDraft;
  defaults: QuoteDefaults;
  photos: Record<string, boolean>;
  /** Editing a saved card, else a new one. */
  cardId?: string;
  onSaved: (card: QuoteCardView) => void;
  onCancel: () => void;
}

export function QuoteDesigner({ start, defaults, photos, cardId, onSaved, onCancel }: Props) {
  const [draft, setDraft] = useState<QuoteDraft>(start);
  const [saving, setSaving] = useState<{ busy: boolean; note: string }>({ busy: false, note: '' });
  const preview = usePreview(draft);
  const size = QUOTE_SIZES[draft.style.size];
  const onStyle = (patch: Partial<QuoteStyle>) => setDraft((d) => ({ ...d, style: { ...d.style, ...patch } }));
  const save = async () => {
    setSaving({ busy: true, note: '' });
    const r = await saveCard(draft, cardId);
    if (typeof r === 'string') { setSaving({ busy: false, note: r }); return; }
    setSaving({ busy: false, note: '' });
    onSaved(r);
  };
  return (
    <div className="grid gap-6 rounded-[20px] border-[1.5px] border-black bg-white p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" data-testid="quote-designer">
      <QuoteControls
        draft={draft} defaults={defaults} speakerPhoto={Boolean(photos[draft.speaker])}
        onDraft={(patch) => setDraft((d) => ({ ...d, ...patch }))} onStyle={onStyle}
      />
      <div className="flex flex-col gap-3">
        <div className="relative flex min-h-[240px] items-center justify-center rounded-[16px] bg-[#F6F7F8] p-4">
          {preview.image ? (
            // eslint-disable-next-line @next/next/no-img-element -- a data URL drawn by the server; next/image adds nothing here
            <img src={preview.image} alt="Preview of the quote card" data-testid="quote-preview" className="max-h-[560px] w-auto max-w-full rounded-[8px] shadow-[0_4px_0_0_#000] ring-[1.5px] ring-black" style={{ aspectRatio: `${size.width} / ${size.height}` }} />
          ) : (
            <span className="text-[14px] text-[#4A4E55]">{preview.failed || 'Drawing the card…'}</span>
          )}
          {preview.image && preview.drawing && <span className="absolute right-3 top-3 rounded-full bg-white px-2.5 py-0.5 text-[12px] text-[#4A4E55] ring-1 ring-[#E3E5E8]">Updating</span>}
        </div>
        <p className="text-[13px] text-[#6B6F76]" role="status">{preview.failed && preview.image ? preview.failed : `${size.width} x ${size.height} PNG. You can also make a short video of the line once it is saved.`}</p>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {saving.note && <span className="mr-auto text-[13px] text-[#C42A14]" role="alert">{saving.note}</span>}
          <button type="button" onClick={onCancel} className={BTN_SECONDARY}>Cancel</button>
          <button type="button" onClick={() => { void save(); }} disabled={saving.busy || !draft.text.trim()} className={BTN_PRIMARY_SM} data-testid="quote-save">{saving.busy ? 'Saving…' : cardId ? 'Save changes' : 'Save card'}</button>
        </div>
      </div>
    </div>
  );
}
