'use client';

import { useEffect, useState } from 'react';
import { Download, Film, Pencil, Trash2 } from 'lucide-react';
import { LAYOUT_LABELS, QUOTE_SIZES, clock, deleteCard, fileLink, getCard, makeVideo, type QuoteCardView } from '@/lib/quotes/quotes';
import { BTN_SECONDARY, FOCUS } from '../ui';
import { useConfirm } from '@/components/cue/ConfirmDialog';

/**
 * One saved quote card in the Moments tab: the card itself, its downloads
 * (PNG, and the video once made), and Edit / Delete. Like a clip row, the
 * video shows its progress while it is made and offers to make it again
 * after the card changed.
 */

const POLL_MS = 3000;

/** While the video is made, asks every few seconds how it is doing. */
function useVideoWatch(card: QuoteCardView, onCard: (c: QuoteCardView) => void): void {
  const rendering = card.video.status === 'rendering';
  useEffect(() => {
    if (!rendering) return;
    const id = window.setInterval(() => {
      void getCard(card.id).then((c) => { if (typeof c !== 'string') onCard(c); });
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [rendering, card.id, onCard]);
}

function Thumb({ card }: { card: QuoteCardView }) {
  const [src, setSrc] = useState<string | null>(null);
  // A new link only when the stored PNG changed (its size is enough to tell).
  const stored = card.png?.size ?? 0;
  const id = card.id;
  useEffect(() => {
    let live = true;
    if (stored) void fileLink(id, 'png', true).then((u) => { if (live) setSrc(u); });
    return () => { live = false; };
  }, [id, stored]);
  const size = QUOTE_SIZES[card.style.size];
  return (
    <span className="block w-[88px] shrink-0 overflow-hidden rounded-[8px] bg-[#F6F7F8] ring-1 ring-[#E3E5E8]" style={{ aspectRatio: `${size.width} / ${size.height}` }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed link to the stored PNG */}
      {src && <img src={src} alt="" className="h-full w-full object-cover" />}
    </span>
  );
}

async function save(id: string, kind: 'png' | 'mp4'): Promise<boolean> {
  const url = await fileLink(id, kind);
  if (!url) return false;
  window.location.assign(url);
  return true;
}

function VideoPart({ card, onCard }: { card: QuoteCardView; onCard: (c: QuoteCardView) => void }) {
  const [note, setNote] = useState('');
  const start = async () => {
    setNote('');
    const r = await makeVideo(card.id);
    if (typeof r === 'string') setNote(r); else onCard(r);
  };
  const v = card.video;
  if (v.status === 'rendering') return <span className="text-[14px] text-[#4A4E55]" role="status">Making the video{v.progress !== null ? ` (${Math.round(v.progress * 100)}%)` : ''}</span>;
  return (
    <>
      {v.status === 'ready' && <button type="button" onClick={() => { void save(card.id, 'mp4').then((ok) => setNote(ok ? '' : 'The download did not start. Try again.')); }} className={BTN_SECONDARY}><Download size={14} aria-hidden /> Video</button>}
      {(v.status === 'none' || v.status === 'error' || !v.upToDate) && (
        <button type="button" onClick={() => { void start(); }} className={BTN_SECONDARY} title="A short video of the line with its sound, the words lighting up as they are said">
          <Film size={14} aria-hidden /> {v.status === 'none' ? 'Make a video' : v.status === 'error' ? 'Try the video again' : 'Make the video again'}
        </button>
      )}
      {v.status === 'error' && <span className="text-[13px] text-[#C42A14]">{v.error}</span>}
      {note && <span className="text-[13px] text-[#4A4E55]" role="status">{note}</span>}
    </>
  );
}

interface Props { card: QuoteCardView; takeNo: number; onCard: (c: QuoteCardView) => void; onEdit: () => void; onDeleted: () => void }

export function QuoteCardRow({ card, takeNo, onCard, onEdit, onDeleted }: Props) {
  const [note, setNote] = useState('');
  const { confirm, dialog } = useConfirm();
  useVideoWatch(card, onCard);
  const remove = async () => {
    if (!await confirm({ title: 'Delete this quote card?', body: 'Its picture and video files are deleted for good.', confirmLabel: 'Delete' })) return;
    if (await deleteCard(card.id)) onDeleted(); else setNote('Could not delete it. Try again.');
  };
  const size = QUOTE_SIZES[card.style.size];
  return (
    <li className="flex gap-4 rounded-[16px] border border-[#E3E5E8] p-4" data-testid="quote-card-row">
      <Thumb card={card} />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-3 font-medium leading-snug">{`“${card.text}”`}</p>
        <p className="mt-1 text-[14px] text-[#6B6F76]">
          {card.speaker ? `${card.speaker} · ` : ''}Take {takeNo} · {clock(card.startSec)} · {LAYOUT_LABELS[card.style.layout]}, {size.width} x {size.height}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => { void save(card.id, 'png').then((ok) => setNote(ok ? '' : 'The download did not start. Try again.')); }} disabled={!card.png} className={BTN_SECONDARY}><Download size={14} aria-hidden /> PNG</button>
          <VideoPart card={card} onCard={onCard} />
          <button type="button" onClick={onEdit} disabled={card.video.status === 'rendering'} className={BTN_SECONDARY}><Pencil size={14} aria-hidden /> Edit</button>
          <button type="button" onClick={() => { void remove(); }} aria-label="Delete this quote card" className={`rounded-full p-2 hover:bg-[#F6F7F8] ${FOCUS}`}><Trash2 size={16} aria-hidden /></button>
          {note && <span className="text-[13px] text-[#C42A14]" role="status">{note}</span>}
        </div>
      </div>
      {dialog}
    </li>
  );
}
