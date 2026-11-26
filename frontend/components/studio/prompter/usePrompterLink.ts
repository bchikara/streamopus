'use client';

import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import {
  approach, pickSections, posFromScroll, rateFor, scrollFromPos, shouldReport, targetPos,
  type PrompterView, type Sent,
} from '@/lib/studio/prompterSync';
import type { PrompterReport } from './usePrompterSync';

/** How often a still prompter looks for a change, instead of every animation frame. */
const IDLE_POLL_MS = 200;

/**
 * How one teleprompter window takes part in the shared prompter:
 * - lead: the host's own. It reports where it is (at most ten times a
 *   second) and, while a producer runs it, obeys their commands.
 * - follow: a 'view only' guest or a producer watching. It eases toward
 *   the host's spot every frame; there is nothing to press.
 * - free: a 'can control' guest. It starts on the host's line, then
 *   scrolls on its own.
 */
export interface PrompterLink {
  kind: 'lead' | 'follow' | 'free';
  view: PrompterView | null;
  viewRef: RefObject<PrompterView | null>;
  serverNow: () => number;
  report?: (r: PrompterReport) => void;
  /** Lead only: a producer is running it, so its own play and speed are off. */
  locked?: boolean;
  /** Replaces the "only you see this" line. */
  status?: string;
  /** Extra header buttons (the host's Share). */
  header?: ReactNode;
  /** A line above the script (the producer banner). */
  banner?: ReactNode;
  /** Replaces the play and speed controls (the producer's bar). */
  controls?: ReactNode;
  /** The script's sections, for a "jump to" list. */
  onSections?: (sections: { index: number; label: string }[]) => void;
}

interface Local {
  isOpen: boolean;
  box: RefObject<HTMLDivElement | null>;
  text: RefObject<HTMLDivElement | null>;
  playing: boolean;
  setPlaying: (on: boolean) => void;
  speed: number;
  setSpeed: (speed: number) => void;
  size: number;
  /** Bumped each time the script is rendered into the window. */
  renderKey: string;
}

const BLOCKS = 'h1,h2,h3,h4,h5,h6,p,li,div,blockquote';

/** The script's innermost blocks, in reading order: the same list on every screen. */
export function sectionBlocks(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(BLOCKS)).filter((el) => !el.querySelector(BLOCKS));
}

export function sectionsOf(root: HTMLElement) {
  return pickSections(sectionBlocks(root).map((el) => ({ tag: el.tagName, text: el.textContent ?? '' })));
}

const textHeight = (text: RefObject<HTMLDivElement | null>) => text.current?.offsetHeight ?? 0;

function useLeadReports(link: PrompterLink | undefined, l: Local, applied: RefObject<number>): void {
  const live = useRef({ playing: l.playing, speed: l.speed, size: l.size });
  useEffect(() => { live.current = { playing: l.playing, speed: l.speed, size: l.size }; }, [l.playing, l.speed, l.size]);
  const report = link?.kind === 'lead' ? link.report : undefined;
  const { isOpen, box, text } = l;
  useEffect(() => {
    if (!isOpen || !report) return;
    let raf = 0;
    let last: Sent | null = null;
    const tick = () => {
      const c = box.current; const h = textHeight(text);
      if (c && h > 0) {
        const cur = { playing: live.current.playing, speed: live.current.speed, pos: posFromScroll(c.scrollTop, h) };
        const now = performance.now();
        if (shouldReport(last, now, cur)) {
          last = { ...cur, at: now };
          report({ ...cur, rate: rateFor(cur.speed, live.current.size, h), cmd: applied.current ?? 0 });
        }
      }
      // Every frame while it scrolls; paused, a hand scroll is caught within IDLE_POLL_MS without a 60 fps layout read.
      if (live.current.playing) raf = requestAnimationFrame(tick); else idle = window.setTimeout(tick, IDLE_POLL_MS);
    };
    let idle = 0;
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); window.clearTimeout(idle); };
  }, [isOpen, report, box, text, applied]);
}

function jumpTo(l: Local, section: number): void {
  const root = l.text.current; const c = l.box.current;
  const target = root ? sectionBlocks(root)[section] : undefined;
  if (!root || !c || !target) return;
  c.scrollTop = Math.max(0, target.offsetTop - root.offsetTop);
}

/** The host's window obeys the producer's latest command once, then reports with its number. */
function useLeadCommands(link: PrompterLink | undefined, l: Local, applied: { current: number }): void {
  const lead = link?.kind === 'lead';
  const view = link?.view ?? null;
  const first = useRef(true);
  useEffect(() => {
    if (!lead || !view || !l.isOpen || !link) return;
    const c = l.box.current; const h = textHeight(l.text);
    if (first.current) {
      // Opening (or reopening after a refresh): land where the show left off, paused until asked.
      first.current = false;
      applied.current = view.cmd;
      if (c && h) c.scrollTop = scrollFromPos(targetPos(view, link.serverNow()), h);
      return;
    }
    if (view.cmd <= applied.current) return;
    applied.current = view.cmd;
    l.setPlaying(view.playing);
    l.setSpeed(view.speed);
    if (view.jump && view.jump.cmd === view.cmd) { jumpTo(l, view.jump.section); return; }
    const want = targetPos(view, link.serverNow());
    if (c && h && Math.abs(posFromScroll(c.scrollTop, h) - want) > 0.005) c.scrollTop = scrollFromPos(want, h);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs per server command; the local setters and refs are stable enough and must not re-trigger it.
  }, [lead, view, l.isOpen]);
  useEffect(() => { if (!l.isOpen) first.current = true; }, [l.isOpen]);
}

/** A follower glides toward the host's spot every frame. */
function useFollow(link: PrompterLink | undefined, l: Local): void {
  const follow = link?.kind === 'follow';
  const viewRef = link?.viewRef; const serverNow = link?.serverNow;
  const { isOpen, box, text } = l;
  useEffect(() => {
    if (!follow || !isOpen || !viewRef || !serverNow) return;
    let raf = 0; let idle = 0; let last = performance.now(); let pos = -1;
    const tick = (now: number) => {
      const c = box.current; const h = textHeight(text); const v = viewRef.current;
      let settled = !v?.playing;
      if (c && h > 0 && v) {
        if (pos < 0 || Math.abs(scrollFromPos(pos, h) - c.scrollTop) > 2) pos = posFromScroll(c.scrollTop, h);
        const target = targetPos(v, serverNow());
        pos = approach(pos, target, now - last);
        c.scrollTop = scrollFromPos(pos, h);
        settled = settled && Math.abs(scrollFromPos(target, h) - c.scrollTop) < 1;
      }
      last = now;
      // The host's prompter is still and we are on its line: look again shortly instead of every frame.
      if (settled) idle = window.setTimeout(() => { last = performance.now(); raf = requestAnimationFrame(tick); }, IDLE_POLL_MS);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); window.clearTimeout(idle); };
  }, [follow, isOpen, viewRef, serverNow, box, text]);
}

/** A free guest starts on the host's line once, then is on their own. */
function useFreeStart(link: PrompterLink | undefined, l: Local): void {
  const free = link?.kind === 'free';
  const placed = useRef(false);
  const { isOpen, box, text, renderKey } = l;
  useEffect(() => {
    if (!isOpen) { placed.current = false; return; }
    const v = link?.viewRef.current; const c = box.current; const h = textHeight(text);
    if (!free || placed.current || !v || !c || !h || !link) return;
    placed.current = true;
    c.scrollTop = scrollFromPos(targetPos(v, link.serverNow()), h);
  }, [free, isOpen, renderKey, link, box, text]);
}

export function usePrompterLink(link: PrompterLink | undefined, l: Local): void {
  const applied = useRef(0);
  useLeadReports(link, l, applied);
  useLeadCommands(link, l, applied);
  useFollow(link, l);
  useFreeStart(link, l);
  const onSections = link?.onSections;
  const { isOpen, text, renderKey } = l;
  useEffect(() => {
    if (isOpen && onSections && text.current) onSections(sectionsOf(text.current));
  }, [isOpen, onSections, text, renderKey]);
}
