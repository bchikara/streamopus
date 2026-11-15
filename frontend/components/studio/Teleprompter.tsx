'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { ChevronDown, ChevronUp, Mic, Pause, Pencil, Play, RotateCcw, X } from 'lucide-react';
import { CUE_EASE } from '@/components/cue/overlay';
import { normalise, useVoiceFollow, voiceFollowSupported } from '@/hooks/useVoiceFollow';

/**
 * The teleprompter, built from what people ask of one (owner, 2026-11-14):
 * - Eye contact: a narrow box pinned top-centre, right under the camera, so the
 *   eyes barely move; the stage and guests stay visible (the old one covered
 *   the whole stage).
 * - Readable: large white type on near-black, a reading line, read lines fade.
 * - Scroll: steady auto-scroll with speed control, or "Follow my voice"
 *   (opt-in, Chrome/Edge), with the reader always able to scroll by hand.
 * - Control: 3-2-1 countdown, Space / arrows / Esc, Edit jumps to Notes,
 *   speed and size are remembered.
 * - Private: only you see it; it is never in the recording or the stream.
 */

interface TeleprompterProps {
  isOpen: boolean;
  onClose: () => void;
  scriptContent: string;
  /** Opens the Notes panel to change the script. */
  onEdit?: () => void;
}

const PREFS = 'cue:prompter';
const READ_LINE = 0.3;

function readPrefs(): { speed: number; size: number } {
  try { const p = JSON.parse(localStorage.getItem(PREFS) ?? '{}'); return { speed: Number(p.speed) || 4, size: Number(p.size) || 34 }; } catch { return { speed: 4, size: 34 }; }
}

/** Wraps every word of the rendered script in a span so voice follow can find it. */
function wrapWords(root: HTMLElement): HTMLSpanElement[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n as Text);
  const spans: HTMLSpanElement[] = [];
  for (const t of texts) {
    const parts = (t.textContent ?? '').split(/(\s+)/);
    const frag = document.createDocumentFragment();
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); continue; }
      const s = document.createElement('span');
      s.textContent = part;
      s.dataset.word = String(spans.length);
      spans.push(s);
      frag.appendChild(s);
    }
    t.replaceWith(frag);
  }
  return spans;
}

const BTN = 'grid h-9 min-w-9 place-items-center rounded-full px-2 text-black transition-colors hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-black disabled:opacity-40';

export default function Teleprompter({ isOpen, onClose, scriptContent, onEdit }: TeleprompterProps) {
  const reduced = useReducedMotion();
  const [playing, setPlaying] = useState(false);
  const [count, setCount] = useState(0);
  const [{ speed, size }, setPrefs] = useState({ speed: 4, size: 34 });
  const [follow, setFollow] = useState(false);
  const [words, setWords] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const spans = useRef<HTMLSpanElement[]>([]);
  const canFollow = voiceFollowSupported();

  useEffect(() => { setPrefs(readPrefs()); }, []);
  useEffect(() => { try { localStorage.setItem(PREFS, JSON.stringify({ speed, size })); } catch { /* not remembered */ } }, [speed, size]);

  // Render the script and index its words whenever it changes.
  useLayoutEffect(() => {
    if (!isOpen || !text.current) return;
    text.current.innerHTML = scriptContent;
    spans.current = wrapWords(text.current);
    setWords(spans.current.map((s) => normalise(s.textContent ?? '')));
  }, [isOpen, scriptContent]);

  const scrollToWord = useCallback((i: number) => {
    const el = spans.current[i]; const c = box.current;
    if (!el || !c) return;
    spans.current.forEach((s, k) => { s.style.opacity = k <= i ? '0.45' : ''; });
    c.scrollTo({ top: Math.max(0, el.offsetTop - c.clientHeight * READ_LINE), behavior: reduced ? 'auto' : 'smooth' });
  }, [reduced]);
  const voice = useVoiceFollow(isOpen && follow, words, scrollToWord);

  // Steady auto-scroll: speed 1-10 is about 0.12 lines a second per step.
  useEffect(() => {
    if (!playing || follow) return;
    let raf = 0; let last = performance.now();
    // Keep the exact position here: browsers round scrollTop to whole pixels,
    // so adding under a pixel per frame to it never moves at all.
    let pos = box.current?.scrollTop ?? 0;
    const tick = (now: number) => {
      const c = box.current; if (!c) return;
      if (Math.abs(c.scrollTop - Math.round(pos)) > 2) pos = c.scrollTop; // the reader scrolled by hand
      pos += ((now - last) / 1000) * speed * 0.12 * size * 1.45;
      c.scrollTop = pos;
      last = now;
      if (c.scrollTop + c.clientHeight >= c.scrollHeight - 1) { setPlaying(false); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, follow, speed, size]);

  // 3-2-1, then go.
  useEffect(() => {
    if (count <= 0) return;
    const t = setTimeout(() => { if (count === 1) setPlaying(true); setCount((c) => c - 1); }, 700);
    return () => clearTimeout(t);
  }, [count]);

  const start = () => { if (playing) setPlaying(false); else setCount(3); };
  const toTop = () => { setPlaying(false); setCount(0); box.current?.scrollTo({ top: 0 }); spans.current.forEach((s) => { s.style.opacity = ''; }); voice.syncTo(0); };
  const bump = (d: number) => setPrefs((p) => ({ ...p, speed: Math.min(10, Math.max(1, p.speed + d)) }));
  const resize = (d: number) => setPrefs((p) => ({ ...p, size: Math.min(64, Math.max(20, p.size + d)) }));

  // After the reader scrolls by hand, voice follow carries on from the reading line.
  const onManualScroll = () => {
    const c = box.current; if (!c || !follow) return;
    const line = c.scrollTop + c.clientHeight * READ_LINE;
    const i = spans.current.findIndex((s) => s.offsetTop >= line);
    if (i >= 0) voice.syncTo(i);
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.key === ' ') { e.preventDefault(); start(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); bump(1); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); bump(-1); }
      else if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const empty = !scriptContent.replace(/<[^>]*>/g, '').trim();

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="pointer-events-none fixed inset-x-0 top-[64px] z-[60] flex justify-center px-4">
        {/* Centred by the wrapper: the animation's transform would cancel a translate centring. */}
        <motion.section
          aria-label="Teleprompter"
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
          transition={{ duration: 0.18, ease: CUE_EASE }}
          className="pointer-events-auto w-[min(720px,100%)]"
        >
          <div className="relative overflow-hidden rounded-[22px] border-2 border-black bg-[#0B0B0C] shadow-[0_4px_0_0_#000]">
            <span className="pointer-events-none absolute left-0 right-0 z-10 border-t-2 border-dashed border-[#C7F000]/50" style={{ top: `${READ_LINE * 100}%` }} aria-hidden="true" />
            <span className="pointer-events-none absolute left-2 z-10 -translate-y-1/2 text-[#C7F000]" style={{ top: `${READ_LINE * 100}%` }} aria-hidden="true">▶</span>
            <div
              ref={box}
              onWheel={onManualScroll}
              onPointerUp={onManualScroll}
              className="h-[min(260px,32vh)] overflow-y-auto px-8 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              style={{ maskImage: 'linear-gradient(to bottom, transparent 0, black 18%, black 82%, transparent 100%)' }}
            >
              <div style={{ height: `calc(min(260px, 32vh) * ${READ_LINE})` }} />
              {empty ? (
                <div className="py-6 text-center text-[18px] text-white/60">
                  Your notes are empty.
                  {onEdit && <button type="button" onClick={onEdit} className="ml-2 font-semibold text-[#C7F000] underline underline-offset-4">Write them</button>}
                </div>
              ) : (
                <div ref={text} className="text-center font-medium leading-[1.45] text-white [&_*]:text-white" style={{ fontSize: `${size}px` }} />
              )}
              <div style={{ height: 'calc(min(260px, 32vh) * 0.75)' }} />
            </div>
            {count > 0 && <div className="absolute inset-0 grid place-items-center bg-black/60 font-tape-display text-[72px] text-white" role="status" aria-live="assertive">{count}</div>}
          </div>

          <div className="mx-auto mt-2 flex w-max max-w-full flex-wrap items-center justify-center gap-1 rounded-full border-2 border-black bg-white px-2 py-1.5 shadow-[0_3px_0_0_#000]">
            <button type="button" onClick={start} disabled={empty || follow} title={follow ? 'Your voice moves the script' : 'Space'} className="flex h-9 items-center gap-1.5 rounded-full bg-black px-3.5 text-[13px] font-semibold text-white disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black">
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />} {playing ? 'Pause' : 'Start'}
            </button>
            <span className="flex items-center" title="Speed (↑ ↓)">
              <button type="button" onClick={() => bump(-1)} className={BTN} aria-label="Slower" disabled={follow}><ChevronDown className="h-4 w-4" /></button>
              <span className="w-[54px] text-center text-[12px] font-semibold tabular-nums">Speed {speed}</span>
              <button type="button" onClick={() => bump(1)} className={BTN} aria-label="Faster" disabled={follow}><ChevronUp className="h-4 w-4" /></button>
            </span>
            <span className="h-5 w-px bg-black/10" aria-hidden="true" />
            <button type="button" onClick={() => resize(-4)} className={`${BTN} text-[13px] font-semibold`} aria-label="Smaller text">A−</button>
            <button type="button" onClick={() => resize(4)} className={`${BTN} text-[15px] font-semibold`} aria-label="Larger text">A+</button>
            {canFollow && (
              <button type="button" onClick={() => { setPlaying(false); setFollow((f) => !f); }} aria-pressed={follow}
                title="Uses your browser's speech service (Chrome sends the audio to Google). Off by default."
                className={`flex h-9 items-center gap-1.5 rounded-full border-[1.5px] px-3 text-[13px] font-semibold ${follow ? 'border-black bg-[#C7F000]' : 'border-black/15 hover:border-black'}`}>
                <Mic className="h-3.5 w-3.5" /> {follow ? (voice.listening ? 'Following your voice' : 'Starting…') : 'Follow my voice'}
              </button>
            )}
            <button type="button" onClick={toTop} className={BTN} aria-label="Back to the top" title="Back to the top"><RotateCcw className="h-4 w-4" /></button>
            {onEdit && <button type="button" onClick={onEdit} className={BTN} aria-label="Edit notes" title="Edit notes"><Pencil className="h-4 w-4" /></button>}
            <button type="button" onClick={onClose} className={BTN} aria-label="Close teleprompter" title="Close (Esc)"><X className="h-4 w-4" /></button>
          </div>
          <p className="mt-1.5 text-center text-[12px] text-[#4A4E55]">{voice.error ?? 'Only you see this. It is not in the recording or the stream.'}</p>
        </motion.section>
        </div>
      )}
    </AnimatePresence>
  );
}
