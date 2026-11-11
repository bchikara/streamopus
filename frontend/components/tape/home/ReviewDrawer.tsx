'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Loader2, X } from 'lucide-react';
import { api } from '@/lib/api';

/**
 * (Closes instantly on purpose: an exit animation here left an invisible
 * full-screen layer behind after a card was removed, blocking the page.)
 *
 * Review moments without leaving the call sheet (Superhuman / Linear triage):
 * a side drawer with the best moment first and why it was picked. K keeps it
 * (renders the clip), S skips it, arrows move, Esc closes. Skip shows Undo for
 * a few seconds because a wrong skip should never cost a moment.
 */

interface Moment { _id: string; title: string; startSec: number; endSec: number; score: number; status: string; signals?: { questionCount?: number; hookCount?: number; paceRatio?: number } }

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

function why(m: Moment): string {
  const bits: string[] = [];
  if ((m.signals?.questionCount ?? 0) > 0) bits.push(`${m.signals!.questionCount} question${m.signals!.questionCount === 1 ? '' : 's'}`);
  if ((m.signals?.hookCount ?? 0) > 0) bits.push('a strong opening line');
  if ((m.signals?.paceRatio ?? 0) > 1.1) bits.push('lively delivery');
  return bits.length ? `Picked for ${bits.join(', ')}.` : 'Picked as a complete thought that stands on its own.';
}

export function ReviewDrawer({ takeId, title, onClose, onDone }: { takeId: string | null; title: string; onClose: () => void; onDone: (remaining: number) => void }) {
  const [list, setList] = useState<Moment[] | null>(null);
  const [i, setI] = useState(0);
  const [undo, setUndo] = useState<Moment | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(0);

  useEffect(() => {
    if (!takeId) return;
    setList(null); setI(0);
    void api.get(`/api/clips?recordingId=${takeId}`).then((r) => setList(((r as { clips?: Moment[] }).clips ?? []).filter((m) => m.status !== 'discarded')));
    setTimeout(() => panel.current?.focus(), 30);
  }, [takeId]);

  const pending = (list ?? []).filter((m) => m.status === 'suggested');
  useEffect(() => { if (list) onDone(pending.length); }, [list]); // eslint-disable-line react-hooks/exhaustive-deps

  const keep = useCallback((m?: Moment) => {
    if (!m || m.status !== 'suggested') return;
    setList((l) => l?.map((x) => (x._id === m._id ? { ...x, status: 'rendering' } : x)) ?? l);
    void api.post(`/api/clips/${m._id}/render`, {}).then((r) => { if (!r.success) setList((l) => l?.map((x) => (x._id === m._id ? { ...x, status: 'error' } : x)) ?? l); });
  }, []);
  const skip = useCallback((m?: Moment) => {
    if (!m || m.status !== 'suggested') return;
    setList((l) => l?.filter((x) => x._id !== m._id) ?? l);
    setUndo(m);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setUndo(null), 5000);
    void api.patch(`/api/clips/${m._id}`, { status: 'discarded' });
  }, []);
  const restore = () => {
    if (!undo) return;
    const m = undo; setUndo(null);
    panel.current?.focus();
    setList((l) => (l ? [m, ...l].sort((a, b) => b.score - a.score) : l));
    void api.patch(`/api/clips/${m._id}`, { status: 'suggested' });
  };

  const onKey = (e: KeyboardEvent | React.KeyboardEvent) => {
    const cur = (list ?? [])[i];
    if (e.key === 'Escape') onClose();
    else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); setI((x) => Math.min((list?.length ?? 1) - 1, x + 1)); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
    else if (e.key.toLowerCase() === 'k') keep(cur);
    else if (e.key.toLowerCase() === 's') skip(cur);
    else if (e.key.toLowerCase() === 'z' && (e.metaKey || e.ctrlKey)) restore();
  };

  // Listen at the window while open: focus can leave the panel (e.g. the Undo button disappearing).
  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;
  useEffect(() => {
    if (!takeId) return;
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA'].includes(el.tagName) || panel.current?.contains(el)) return;
      onKeyRef.current(e);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [takeId]);

  return (
    <>
      {takeId && (
        <motion.div className="fixed inset-0 z-[70] bg-black/20" initial={{ opacity: 0 }} animate={{ opacity: 1 }} onClick={onClose}>
          <motion.div
            ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Moments in ${title}`} onKeyDown={(e) => onKeyRef.current(e)} onClick={(e) => e.stopPropagation()}
            className="absolute inset-y-0 right-0 flex w-full max-w-[460px] flex-col bg-white shadow-[-30px_0_60px_-30px_rgba(0,0,0,0.35)] outline-none"
            initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1, transition: { type: 'spring', stiffness: 380, damping: 34 } }}
          >
            <header className="flex items-start justify-between gap-4 border-b border-[#E3E5E8] p-5">
              <div>
                <p className="text-[14px] text-[#6B6F76]">Moments in</p>
                <h2 className="font-tape-display text-[24px] font-medium leading-tight">{title}</h2>
                <p className="mt-1 text-[13px] text-[#6B6F76]"><kbd className="rounded border px-1">K</kbd> keep · <kbd className="rounded border px-1">S</kbd> skip · or swipe right to keep, left to skip</p>
              </div>
              <button type="button" onClick={onClose} aria-label="Close" className={`grid h-9 w-9 place-items-center rounded-full hover:bg-[#F1F2F4] ${FOCUS}`}><X size={18} /></button>
            </header>
            <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
              {!list && [0, 1, 2].map((k) => <div key={k} className="h-[136px] animate-pulse rounded-[16px] bg-[#F6F7F8]" />)}
              {list && !list.length && <p className="rounded-[16px] bg-[#F6F7F8] p-4 text-[15px] text-[#4A4E55]">All done. Every moment in this take has been reviewed.</p>}
              {list?.map((m, k) => {
                const kept = m.status === 'rendering' || m.status === 'ready';
                return (
                  <motion.article
                    key={m._id}
                    onClick={() => setI(k)}
                    drag={m.status === 'suggested' ? 'x' : false}
                    dragConstraints={{ left: 0, right: 0 }}
                    dragElastic={0.5}
                    onDragEnd={(_, info) => { if (info.offset.x > 110) keep(m); else if (info.offset.x < -110) skip(m); }}
                    className={`touch-pan-y rounded-[16px] border-2 p-4 transition-colors ${k === i ? 'border-black' : 'border-transparent bg-[#F6F7F8]'} ${kept ? '!border-black !bg-[#C7F000]' : ''}`}
                  >
                    <div className="flex items-center justify-between text-[13px] tabular-nums text-[#4A4E55]">
                      <span>{clock(m.startSec)} to {clock(m.endSec)} · {Math.round(m.endSec - m.startSec)}s</span>
                      <span className="rounded-full bg-white px-2 py-0.5 font-semibold text-black">{m.score}</span>
                    </div>
                    <p className="mt-2 text-[16px] font-medium leading-snug">&ldquo;{m.title}&rdquo;</p>
                    <p className="mt-1 text-[14px] text-[#4A4E55]">{why(m)}</p>
                    {kept ? (
                      <p className="mt-3 flex items-center gap-2 text-[14px] font-semibold">{m.status === 'ready' ? <Check size={16} /> : <Loader2 size={16} className="animate-spin" />} {m.status === 'ready' ? 'Clip ready' : 'Making the clip'}</p>
                    ) : m.status === 'error' ? (
                      <p className="mt-3 text-[14px] text-[#C42A14]">This clip could not be made. Press K to try again.</p>
                    ) : (
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <button type="button" onClick={() => skip(m)} className={`flex items-center justify-center gap-1.5 rounded-full border-[1.5px] border-[#C9CDD2] bg-white py-2 text-[14px] font-medium hover:border-black ${FOCUS}`}><X size={15} /> Skip</button>
                        <button type="button" onClick={() => keep(m)} className={`flex items-center justify-center gap-1.5 rounded-full border-2 border-black bg-[#C7F000] py-2 text-[14px] font-semibold ${FOCUS}`}><Check size={15} /> Keep</button>
                      </div>
                    )}
                  </motion.article>
                );
              })}
            </div>
            {undo && (
              <div className="m-4 flex items-center justify-between rounded-[14px] bg-black px-4 py-3 text-[14px] text-white motion-safe:animate-[fadeIn_160ms_ease-out]" role="status">
                Moment skipped
                <button type="button" onClick={restore} className="rounded font-semibold text-[#C7F000] underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">Undo</button>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </>
  );
}
