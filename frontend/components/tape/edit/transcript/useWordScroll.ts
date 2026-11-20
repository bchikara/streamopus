'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { turnOf, type Turn } from '@/lib/edit/textSearch';

/**
 * Bringing a word into view, and following the playhead without fighting the
 * reader: after the person scrolls, following waits a few seconds and a
 * "Back to the playhead" button is offered instead (YouTube's transcript,
 * Google Docs' "jump to cursor").
 */

/** After the person scrolls, following the playhead waits this long. */
const FOLLOW_PAUSE_MS = 4000;

export const wordId = (uid: string, i: number) => `${uid}-w${i}`;

export function useWordScroll(uid: string, scroller: RefObject<HTMLDivElement | null>, rowTop: (row: number) => number, turns: ReadonlyArray<Turn>) {
  /** True when the word is fully in view, false when it is in the page but out of view, null when it is not in the page. */
  const visible = useCallback((i: number): boolean | null => {
    const el = document.getElementById(wordId(uid, i));
    const box = scroller.current?.getBoundingClientRect();
    if (!el || !box) return null;
    const r = el.getBoundingClientRect();
    return r.top >= box.top + 4 && r.bottom <= box.bottom - 4;
  }, [uid, scroller]);

  /** Puts the word a third of the way down the view. */
  const scrollToWord = useCallback((i: number, smooth = false) => {
    const box = scroller.current;
    if (!box || i < 0) return;
    const place = (): boolean => {
      const el = document.getElementById(wordId(uid, i));
      if (!el) return false;
      const delta = el.getBoundingClientRect().top - box.getBoundingClientRect().top;
      box.scrollTo({ top: box.scrollTop + delta - box.clientHeight * 0.35, behavior: smooth ? 'smooth' : 'auto' });
      return true;
    };
    if (place()) return;
    // Its turn is not in the page yet: go to where the turn is, then place the word once it is drawn.
    box.scrollTop = Math.max(0, rowTop(turnOf(turns, i)) - 40);
    requestAnimationFrame(() => requestAnimationFrame(place));
  }, [uid, scroller, rowTop, turns]);

  return { visible, scrollToWord };
}

export function useFollowPlayhead(active: number, busy: () => boolean, visible: (i: number) => boolean | null, scrollToWord: (i: number, smooth?: boolean) => void) {
  const [away, setAway] = useState(false);
  const userScrollAt = useRef(-FOLLOW_PAUSE_MS);
  const isBusy = useRef(busy);
  isBusy.current = busy;
  const paused = () => performance.now() - userScrollAt.current < FOLLOW_PAUSE_MS;

  useEffect(() => {
    if (active < 0 || isBusy.current()) return;
    const shown = visible(active);
    if (performance.now() - userScrollAt.current < FOLLOW_PAUSE_MS) { setAway(shown !== true); return; }
    setAway(false);
    if (shown !== true) scrollToWord(active, shown === false);
  }, [active, visible, scrollToWord]);

  const userScrolled = useCallback(() => { userScrollAt.current = performance.now(); }, []);
  /** Called on every scroll: the button comes and goes as the playhead word leaves and enters the view. */
  const onScrolled = () => { if (active >= 0 && paused()) setAway(visible(active) !== true); };
  const back = () => { userScrollAt.current = -FOLLOW_PAUSE_MS; setAway(false); scrollToWord(active); };
  return { away: away && active >= 0, userScrolled, onScrolled, back };
}
