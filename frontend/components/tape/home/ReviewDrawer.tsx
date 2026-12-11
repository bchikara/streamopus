'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Loader2, X } from 'lucide-react';
import { api } from '@/lib/api';
import { failureOf, type LoadError } from '@/lib/net/loadError';
import { LoadFailed } from '../states/LoadFailed';
import { Bone } from '../states/Skeleton';
import { ClipDownload, useRenderWatch } from '../clips/ClipFile';
import { ClipReview, type ClipReviewHandle } from '../clips/ClipReview';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { arrange, type MomentFilter, type MomentSort } from '@/lib/clips/moments';
import { MomentBar, MomentChip, MomentWhy, useMoments } from '../clips/MomentScoring';

/**
 * (Closes instantly on purpose: an exit animation here left an invisible
 * full-screen layer behind after a card was removed, blocking the page.)
 *
 * Review moments without leaving the call sheet (Superhuman / Linear triage):
 * a side drawer with the best moment first and why it was picked. K keeps it
 * (renders the clip), S skips it, arrows move, Esc closes. Skip shows Undo for
 * a few seconds because a wrong skip should never cost a moment.
 *
 * The open moment plays in place and can be fixed before it is made (start,
 * end, crop): see clips/ClipReview. Keep saves any change first, then renders.
 *
 * Each moment carries a label chip, score and one muted "Picked for ..."
 * line with a "Why?" disclosure (clips/MomentScoring MomentWhy) holding the
 * full reasons, what the scores are based on and the AI note. Keep and Skip
 * for the open moment sit in the sheet's footer, always in view (Riverside's
 * Magic Clips keep the decision under the player; Opus Clip keeps the
 * explanation one click away): the explanations can never push them below
 * the fold. The list filters by label and sorts by score or time.
 */

interface Moment {
  _id: string; title: string; startSec: number; endSec: number; score: number; status: string;
  adjustedStartSec?: number; adjustedEndSec?: number; cropBias?: number;
  rendered?: { startSec: number; endSec: number; cropBias: number };
  /** One made file per shape (clip formats). */
  renders?: Array<{ aspect: string }>;
  /** From the server once known: false when a chosen shape is missing or cut before the last change. */
  upToDate?: boolean;
  signals?: { questionCount?: number; hookCount?: number; paceRatio?: number };
  /** Why the detector picked it, strongest first ("laughter", "loud moment", "strong opening line"); absent on older suggestions. */
  reasons?: string[];
}

/** The start and end the clip will be made with: the person's own when set. */
const span = (m: Moment) => ({ startSec: m.adjustedStartSec ?? m.startSec, endSec: m.adjustedEndSec ?? m.endSec });
/** A made clip whose file was cut before the last change. */
const outOfDate = (m: Moment) => {
  if (m.upToDate !== undefined) return m.status === 'ready' && !m.upToDate;
  const now = span(m);
  return m.status === 'ready' && Boolean(m.rendered) && (m.rendered!.startSec !== now.startSec || m.rendered!.endSec !== now.endSec || m.rendered!.cropBias !== (m.cropBias ?? 0.5));
};
const canMake = (m: Moment) => m.status === 'suggested' || m.status === 'error' || outOfDate(m);

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** "a, b and c" */
const listed = (bits: string[]) => (bits.length > 1 ? `${bits.slice(0, -1).join(', ')} and ${bits[bits.length - 1]}` : bits[0]);

/**
 * The reasons the server gives (sound and picture moments such as laughter or a
 * lively exchange, then what was said), in one calm line like Opus Clip's
 * "why this clip". Older suggestions without them fall back to the signals.
 */
function why(m: Moment): string {
  if (m.reasons?.length) return `Picked for ${listed(m.reasons.slice(0, 4))}.`;
  const bits: string[] = [];
  if ((m.signals?.questionCount ?? 0) > 0) bits.push(`${m.signals!.questionCount} question${m.signals!.questionCount === 1 ? '' : 's'}`);
  if ((m.signals?.hookCount ?? 0) > 0) bits.push('a strong opening line');
  if ((m.signals?.paceRatio ?? 0) > 1.1) bits.push('lively delivery');
  return bits.length ? `Picked for ${listed(bits)}.` : 'Picked as a complete thought that stands on its own.';
}

export function ReviewDrawer({ takeId, title, onClose, onDone }: { takeId: string | null; title: string; onClose: () => void; onDone: (remaining: number) => void }) {
  const [list, setList] = useState<Moment[] | null>(null);
  const [failed, setFailed] = useState<LoadError | null>(null);
  const [round, setRound] = useState(0);
  const [i, setI] = useState(0);
  const [undo, setUndo] = useState<Moment | null>(null);
  const [made, setMade] = useState<Record<string, number>>({});
  const panel = useFocusScope<HTMLDivElement>(Boolean(takeId), onClose);
  const timer = useRef<number>(0);
  const review = useRef<ClipReviewHandle>(null);
  const openId = useRef<string | null>(null);
  const [filter, setFilter] = useState<MomentFilter>('all');
  const [sort, setSort] = useState<MomentSort>('score');
  const scoring = useMoments(takeId ? [takeId] : []);
  const shown = useMemo(() => (list ? arrange(list, (m) => ({ id: m._id, startSec: span(m).startSec, score: m.score }), scoring.moments, filter, sort) : null), [list, scoring.moments, filter, sort]);
  const pick = (f: MomentFilter) => { setFilter(f); setI(0); };
  const order = (s: MomentSort) => { setSort(s); setI(0); };

  useEffect(() => {
    if (!takeId) return;
    setList(null); setI(0); setFailed(null);
    // A failed load says so with Try again, never "All done" (components/tape/states).
    void api.get(`/api/clips?recordingId=${takeId}`).then((r) => {
      const clips = (r as { clips?: Moment[] }).clips;
      if (r.success === false || !Array.isArray(clips)) { setFailed(failureOf(r)); return; }
      setList(clips.filter((m) => m.status !== 'discarded'));
    });
    if (round === 0) setTimeout(() => panel.current?.focus(), 30);
  }, [takeId, round, panel]);

  const current = shown?.[i];
  openId.current = current?._id ?? null;
  const pending = (list ?? []).filter((m) => m.status === 'suggested');
  useEffect(() => { if (list) onDone(pending.length); }, [list]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = useCallback((id: string, change: Partial<Moment>) => setList((l) => l?.map((x) => (x._id === id ? { ...x, ...change } : x)) ?? l), []);
  const keep = useCallback(async (m?: Moment) => {
    if (!m || !canMake(m)) return;
    // A change made a moment ago must be saved before the clip is cut from it.
    if (openId.current === m._id && review.current && !(await review.current.flush())) return;
    patch(m._id, { status: 'rendering' });
    const r = await api.post(`/api/clips/${m._id}/render`, {});
    if (!r.success) patch(m._id, { status: 'error' });
  }, [patch]);
  // A clip that just finished was cut with the values it has now (changes are refused while it is being made).
  useRenderWatch((list ?? []).filter((m) => m.status === 'rendering').map((m) => m._id), (c) => {
    setList((l) => l?.map((x) => (x._id === c.id ? {
      ...x, status: c.status, upToDate: c.renderUpToDate,
      rendered: c.status === 'ready' ? { ...span(x), cropBias: x.cropBias ?? 0.5 } : x.rendered,
      renders: c.formats ? c.formats.filter((f) => f.made).map((f) => ({ aspect: f.aspect })) : x.renders,
    } : x)) ?? l);
  }, (id, fraction) => setMade((p) => ({ ...p, [id]: fraction })));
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
    const cur = (shown ?? [])[i];
    const onButton = (e.target as HTMLElement | null)?.tagName === 'BUTTON';
    if (e.key === 'Escape') return;
    if (!(e.key === ' ' && onButton) && review.current?.key(e)) e.preventDefault();
    else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); setI((x) => Math.min((shown?.length ?? 1) - 1, x + 1)); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
    else if (e.key.toLowerCase() === 'k') void keep(cur);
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
  }, [takeId, panel]);

  return (
    <>
      {takeId && (
        <motion.div className="fixed inset-0 z-[70] bg-black/20" initial={{ opacity: 0 }} animate={{ opacity: 1 }} onClick={onClose}>
          <motion.div
            ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Moments in ${title}`} onKeyDown={(e) => onKeyRef.current(e)} onClick={(e) => e.stopPropagation()}
            className="absolute inset-y-0 right-0 flex w-full max-w-[580px] flex-col bg-white shadow-[-30px_0_60px_-30px_rgba(0,0,0,0.35)] outline-none"
            initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1, transition: { type: 'spring', stiffness: 380, damping: 34 } }}
          >
            <header className="flex items-start justify-between gap-4 border-b border-[#E3E5E8] p-5">
              <div>
                <p className="text-[14px] text-[#6B6F76]">Moments in</p>
                <h2 className="font-tape-display text-[24px] font-medium leading-tight">{title}</h2>
                <p className="mt-1 text-[13px] text-[#6B6F76]"><kbd className="rounded border px-1">Space</kbd> play · <kbd className="rounded border px-1">K</kbd> keep · <kbd className="rounded border px-1">S</kbd> skip</p>
              </div>
              <button type="button" onClick={onClose} aria-label="Close" className={`grid h-9 w-9 place-items-center rounded-full hover:bg-[#F1F2F4] ${FOCUS}`}><X size={18} /></button>
            </header>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {!list && failed && <LoadFailed error={failed} what="these moments" onRetry={() => setRound((n) => n + 1)} compact />}
              {!list && !failed && <div role="status" aria-busy="true" aria-label="Loading moments" className="space-y-3">{[0, 1, 2].map((k) => <Bone key={k} className="h-[136px] rounded-[16px]" />)}</div>}
              {list && list.length > 0 && (
                <MomentBar
                  compact ids={list.map((m) => m._id)} moments={scoring.moments} filter={filter} onFilter={pick} sort={sort} onSort={order}
                  ai={scoring.ai} busy={scoring.busy} note={scoring.note} onScore={() => { void scoring.scoreWithAi(); }}
                />
              )}
              {list && list.length > 0 && shown?.length === 0 && <p className="rounded-[16px] bg-[#F6F7F8] p-4 text-[15px] text-[#4A4E55]">No moments with this label. Choose All to see the rest.</p>}
              {list && !list.length && <p className="rounded-[16px] bg-[#F6F7F8] p-4 text-[15px] text-[#4A4E55]">All done. Every moment in this take has been reviewed.</p>}
              {shown?.map((m, k) => {
                const kept = m.status === 'rendering' || m.status === 'ready';
                const open = k === i;
                const at = span(m);
                const mv = scoring.moments[m._id];
                return (
                  <motion.article
                    key={m._id}
                    onClick={() => setI(k)}
                    drag={m.status === 'suggested' && !open ? 'x' : false}
                    dragConstraints={{ left: 0, right: 0 }}
                    dragElastic={0.5}
                    onDragEnd={(_, info) => { if (info.offset.x > 110) void keep(m); else if (info.offset.x < -110) skip(m); }}
                    className={`touch-pan-y rounded-[16px] border-2 p-4 transition-colors ${k === i ? 'border-black' : 'border-transparent bg-[#F6F7F8]'} ${kept ? '!border-black !bg-[#C7F000]' : ''}`}
                  >
                    <div className="flex items-center justify-between text-[13px] tabular-nums text-[#4A4E55]">
                      <span>{clock(at.startSec)} to {clock(at.endSec)} · {Math.round(at.endSec - at.startSec)}s{at.startSec !== m.startSec || at.endSec !== m.endSec ? ' · changed by you' : ''}</span>
                      <span className="flex items-center gap-1.5">
                        <MomentChip view={mv} />
                        <span data-testid="moment-score" aria-label={`Score ${mv?.score ?? m.score}${mv?.source === 'ai' ? ' from AI' : ''}`} className="rounded-full bg-white px-2 py-0.5 font-semibold text-black">{mv?.score ?? m.score}</span>
                      </span>
                    </div>
                    <p className="mt-2 text-[16px] font-medium leading-snug">&ldquo;{m.title}&rdquo;</p>
                    <MomentWhy view={mv} reasons={m.reasons} basis={scoring.basis} ai={scoring.ai} fallback={why(m)} />
                    {open && (
                      <div className="mt-3 rounded-[14px] bg-white p-3">
                        <ClipReview
                          ref={review} clipId={m._id} others={(list ?? []).length - 1} folded
                          onClip={(c) => patch(c.id, { adjustedStartSec: c.adjusted ? c.startSec : undefined, adjustedEndSec: c.adjusted ? c.endSec : undefined, cropBias: c.cropBias, upToDate: c.renderUpToDate })}
                        />
                      </div>
                    )}
                    {kept ? (
                      <div className="mt-3 flex flex-wrap items-center gap-2 text-[14px] font-semibold">
                        <span className="flex items-center gap-2">{m.status === 'ready' ? <Check size={16} /> : <Loader2 size={16} className="animate-spin" />} {m.status === 'ready' ? (outOfDate(m) ? 'Clip ready, made before your last change' : 'Clip ready') : `Making the clip${made[m._id] !== undefined ? ` (${Math.round(made[m._id] * 100)}%)` : ''}`}</span>
                        {m.status === 'ready' && <ClipDownload clipId={m._id} shapes={m.renders?.map((r) => r.aspect)} />}
                        {outOfDate(m) && <button type="button" onClick={() => { void keep(m); }} className={`rounded-full border-[1.5px] border-black bg-white px-4 py-2 text-[14px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`}>Make it again</button>}
                      </div>
                    ) : m.status === 'error' ? (
                      <p role="alert" className="mt-3 text-[14px] text-[#C42A14]">This clip could not be made. Press K to try again.</p>
                    ) : null}
                  </motion.article>
                );
              })}
            </div>
            {current && current.status === 'suggested' && (
              <footer className="grid grid-cols-2 gap-2 border-t border-[#E3E5E8] bg-white p-4" data-testid="review-actions" aria-label="Decide on the open moment">
                <button type="button" onClick={() => skip(current)} className={`flex items-center justify-center gap-1.5 rounded-full border-[1.5px] border-[#C9CDD2] bg-white py-2.5 text-[14px] font-medium hover:border-black ${FOCUS}`}><X size={15} /> Skip</button>
                <button type="button" onClick={() => { void keep(current); }} className={`flex items-center justify-center gap-1.5 rounded-full border-2 border-black bg-[#C7F000] py-2.5 text-[14px] font-semibold ${FOCUS}`}><Check size={15} /> Keep</button>
              </footer>
            )}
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
