'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { ChevronDown, ChevronUp, Mic, Pause, Pencil, Play, RotateCcw, X } from 'lucide-react';
import { CUE_EASE } from '@/components/cue/overlay';
import { normalise, useVoiceFollow, voiceFollowSupported } from '@/hooks/useVoiceFollow';
import { cleanRich } from '@/lib/text/cleanRich';
import { usePrompterLink, type PrompterLink } from '@/components/studio/prompter/usePrompterLink';
import { useViewportFit } from '@/components/studio/prompter/useViewportFit';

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
 * 2026-11-15 rebuild (owner: controls floated over the stage; research:
 * Riverside's prompter is one resizable window with speed, size, start point,
 * flip and voice follow; app reviews ask for finer speed steps that stay
 * remembered, and bigger text): one window with its controls inside, drag the
 * bottom edge to resize, half-step speeds, Mirror for glass rigs.
 * 2026-11-25 sharing (prompter/usePrompterLink.ts): the host can share the
 * script with guests (follow along or scroll their own) and a producer can
 * run the host's prompter, the way a teleprompter operator does on set
 * (PromptSmart / Teleprompter.com remote control: the talent's screen says a
 * remote is in charge and the talent can take it back).
 */

interface TeleprompterProps {
  isOpen: boolean;
  onClose: () => void;
  scriptContent: string;
  /** Opens the Notes panel to change the script. */
  onEdit?: () => void;
  /** Shared prompter: lead (host), follow (view only, producer watching) or free (guest who scrolls). */
  link?: PrompterLink;
}

const PREFS = 'cue:prompter';
const READ_LINE = 0.3;

type See = 'solid' | 'see' | 'clear';
interface Prefs { speed: number; size: number; height: number; mirror: boolean; see: See }
// See-through by default: teleprompter apps (Teleprompter.com, VODIUM, Prompt+, Speakflow) let you see the call behind the script.
const DEFAULTS: Prefs = { speed: 4, size: 34, height: 260, mirror: false, see: 'see' };
const SEE_BG: Record<See, string> = { solid: 'rgba(255,255,255,1)', see: 'rgba(255,255,255,0.62)', clear: 'rgba(255,255,255,0.18)' };
const SEE_LABEL: Record<See, string> = { solid: 'Solid', see: 'See-through', clear: 'Clear' };

function readPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Partial<Prefs>;
    return { speed: Number(p.speed) || 4, size: Number(p.size) || 34, height: Math.min(560, Math.max(160, Number(p.height) || 260)), mirror: p.mirror === true, see: p.see === 'solid' || p.see === 'clear' ? p.see : 'see' };
  } catch { return DEFAULTS; }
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


export default function Teleprompter({ isOpen, onClose, scriptContent, onEdit, link }: TeleprompterProps) {
  const reduced = useReducedMotion();
  const [playing, setPlaying] = useState(false);
  const [count, setCount] = useState(0);
  const [{ speed, size, height, mirror, see }, setPrefs] = useState<Prefs>(DEFAULTS);
  const [follow, setFollow] = useState(false);
  const [words, setWords] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const section = useRef<HTMLElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const spans = useRef<HTMLSpanElement[]>([]);
  const canFollow = voiceFollowSupported();
  // The remembered height, never taller than what fits on screen (a phone held sideways has ~390 px).
  const fit = useViewportFit(isOpen, section, box);
  const shown = fit === null ? height : Math.min(height, fit);

  useEffect(() => { setPrefs(readPrefs()); }, []);
  useEffect(() => { try { localStorage.setItem(PREFS, JSON.stringify({ speed, size, height, mirror, see })); } catch { /* not remembered */ } }, [speed, size, height, mirror, see]);

  // Render the script and index its words whenever it changes.
  useLayoutEffect(() => {
    if (!isOpen || !text.current) return;
    // Scripts saved before paste cleaning may still carry colours and backgrounds: drop them here too.
    text.current.innerHTML = cleanRich(scriptContent);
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
  const setSpeed = useCallback((v: number) => setPrefs((p) => ({ ...p, speed: v })), []);
  usePrompterLink(link, { isOpen, box, text, playing, setPlaying, speed, setSpeed, size, renderKey: scriptContent });
  // A follower has nothing to press; the host's window is steered while a producer runs it.
  const steered = link?.kind === 'follow' || link?.locked === true;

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
  const bump = (d: number) => setPrefs((p) => ({ ...p, speed: Math.min(10, Math.max(0.5, Math.round((p.speed + d * 0.5) * 2) / 2)) }));
  // Drag the bottom edge to make the window taller or shorter (Riverside: drag to resize).
  const startResize = (e: React.PointerEvent) => {
    const y0 = e.clientY; const h0 = shown;
    const move = (ev: PointerEvent) => setPrefs((p) => ({ ...p, height: Math.min(560, Math.max(160, h0 + ev.clientY - y0)) }));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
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
      if (e.key === 'Escape') onClose();
      else if (steered) return;
      else if (e.key === ' ') { e.preventDefault(); start(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); bump(1); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); bump(-1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const empty = !scriptContent.replace(/<[^>]*>/g, '').trim();

  const TOOL = 'grid h-9 min-w-9 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11 place-items-center rounded-full px-2 text-[#2B2E33] hover:bg-[#F6F7F8] hover:text-black disabled:opacity-35 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
  return (
    <AnimatePresence>
      {isOpen && (
        <div className="pointer-events-none fixed inset-x-0 top-[64px] z-[60] flex justify-center px-4">
        {/* Centred by the wrapper: the animation's transform would cancel a translate centring. */}
        <motion.section
          ref={section}
          aria-label="Teleprompter"
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
          transition={{ duration: 0.18, ease: CUE_EASE }}
          className="pointer-events-auto w-[min(760px,100%)] overflow-hidden rounded-[22px] border-2 border-black text-black shadow-[0_4px_0_0_#000]"
        >
          <header className="flex items-center gap-2 border-b border-[#E3E5E8] bg-white py-1.5 pl-4 pr-1.5">
            <p className="text-[13px] font-semibold">Teleprompter</p>
            <p className="min-w-0 flex-1 truncate text-[12px] text-[#6B6F76]">{voice.error ?? link?.status ?? 'Only you see this. It is not in the recording or the stream.'}</p>
            {link?.header}
            {onEdit && <button type="button" onClick={onEdit} className={TOOL} aria-label="Edit script" title="Edit script"><Pencil className="h-4 w-4" /></button>}
            <button type="button" onClick={onClose} className={TOOL} aria-label="Close teleprompter" title="Close (Esc)"><X className="h-4 w-4" /></button>
          </header>

          {link?.banner}
          <div className="relative transition-colors" style={{ background: SEE_BG[see] }}>
            {!empty && <span className="pointer-events-none absolute left-0 right-0 z-10 border-t-2 border-[#C7F000]" style={{ top: `${READ_LINE * 100}%` }} aria-hidden="true" />}
            {!empty && <span className="pointer-events-none absolute left-2 z-10 -translate-y-1/2 text-black" style={{ top: `${READ_LINE * 100}%` }} aria-hidden="true">▶</span>}
            <div
              ref={box}
              data-testid="prompter-scroll"
              onWheel={onManualScroll}
              onPointerUp={onManualScroll}
              className={`${link?.kind === 'follow' ? 'overflow-hidden' : 'overflow-y-auto'} px-8 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}
              style={{ height: shown, maskImage: empty ? undefined : 'linear-gradient(to bottom, transparent 0, black 18%, black 82%, transparent 100%)' }}
            >
              {empty ? (
                <div className="grid h-full place-items-center text-center">
                  <div>
                    <p className="text-[18px] font-medium">No script yet</p>
                    <p className="mt-1 text-[14px] text-[#4A4E55]">{link?.kind === 'lead' || !link ? 'Write your intro, questions or talking points in Notes.' : 'The host has not written a script yet.'}</p>
                    {onEdit && <button type="button" onClick={onEdit} className="mt-4 inline-flex items-center gap-2 rounded-full border-2 border-black bg-[#C7F000] px-4 py-2 text-[14px] font-semibold text-black shadow-[0_3px_0_0_#000]"><Pencil className="h-4 w-4" /> Write your script</button>}
                  </div>
                </div>
              ) : (
                <>
                  <div style={{ height: shown * READ_LINE }} />
                  <div ref={text} className="text-center font-medium leading-[1.45] text-black [&_*]:text-black" style={{ fontSize: `${size}px`, transform: mirror ? 'scaleX(-1)' : undefined, textShadow: see === 'solid' ? undefined : '0 0 3px #fff, 0 0 8px #fff, 0 0 14px rgba(255,255,255,0.9)' }} />
                  <div style={{ height: shown * 0.75 }} />
                </>
              )}
            </div>
            {count > 0 && <div className="absolute inset-0 grid place-items-center bg-white/75 font-tape-display text-[72px] text-black" role="status" aria-live="assertive">{count}</div>}
          </div>

          {!empty && link?.controls}
          {!empty && link?.kind === 'follow' && !link.controls && (
            <div className="flex items-center justify-center gap-1 border-t border-[#E3E5E8] bg-white px-2 py-1.5">
              <p className="px-2 text-[13px] font-medium text-[#4A4E55]">Following the host&apos;s prompter</p>
              <button type="button" onClick={() => resize(-4)} className={`${TOOL} text-[13px] font-semibold`} aria-label="Smaller text">A−</button>
              <button type="button" onClick={() => resize(4)} className={`${TOOL} text-[15px] font-semibold`} aria-label="Larger text">A+</button>
            </div>
          )}
          {!empty && !steered && !link?.controls && (
            <div className="flex flex-wrap items-center justify-center gap-1 border-t border-[#E3E5E8] bg-white px-2 py-1.5">
              <button type="button" onClick={start} disabled={follow} title={follow ? 'Your voice moves the script' : 'Space'} className="flex h-9 items-center gap-1.5 rounded-full border-2 border-black bg-[#C7F000] px-4 text-[13px] font-semibold text-black disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black">
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />} {playing ? 'Pause' : 'Start'}
              </button>
              <span className="flex items-center" title="Speed (↑ ↓)">
                <button type="button" onClick={() => bump(-1)} className={TOOL} aria-label="Slower" disabled={follow}><ChevronDown className="h-4 w-4" /></button>
                <span className="w-[64px] text-center text-[12px] font-semibold tabular-nums">Speed {speed % 1 ? speed.toFixed(1) : speed}</span>
                <button type="button" onClick={() => bump(1)} className={TOOL} aria-label="Faster" disabled={follow}><ChevronUp className="h-4 w-4" /></button>
              </span>
              <span className="h-5 w-px bg-black/10" aria-hidden="true" />
              <button type="button" onClick={() => resize(-4)} className={`${TOOL} text-[13px] font-semibold`} aria-label="Smaller text">A−</button>
              <button type="button" onClick={() => resize(4)} className={`${TOOL} text-[15px] font-semibold`} aria-label="Larger text">A+</button>
              <span className="h-5 w-px bg-black/10" aria-hidden="true" />
              {canFollow && (
                <button type="button" onClick={() => { setPlaying(false); setFollow((f) => !f); }} aria-pressed={follow}
                  title="Uses your browser's speech service (Chrome sends the audio to Google). Off by default."
                  className={`flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold ${follow ? 'border-[1.5px] border-black bg-[#C7F000] text-black' : 'text-[#2B2E33] hover:bg-[#F6F7F8]'}`}>
                  <Mic className="h-3.5 w-3.5" /> {follow ? (voice.listening ? 'Following your voice' : 'Starting…') : 'Follow my voice'}
                </button>
              )}
              <button type="button" onClick={() => setPrefs((p) => ({ ...p, mirror: !p.mirror }))} aria-pressed={mirror} title="Flip the text for a teleprompter glass" className={`${TOOL} text-[13px] font-semibold ${mirror ? '!bg-black !text-white' : ''}`}>Mirror</button>
              <button type="button" onClick={() => setPrefs((p) => ({ ...p, see: p.see === 'solid' ? 'see' : p.see === 'see' ? 'clear' : 'solid' }))} title="How much of the call shows through behind the script" className={`${TOOL} text-[13px] font-semibold`}>{SEE_LABEL[see]}</button>
              <button type="button" onClick={toTop} className={TOOL} aria-label="Back to the top" title="Back to the top"><RotateCcw className="h-4 w-4" /></button>
            </div>
          )}
          <div role="separator" aria-orientation="horizontal" aria-label="Drag to resize" onPointerDown={startResize} className="flex h-3 cursor-ns-resize items-center justify-center bg-white hover:bg-[#F6F7F8]">
            <span className="h-1 w-10 rounded-full bg-black/20" />
          </div>
        </motion.section>
        </div>
      )}
    </AnimatePresence>
  );
}
