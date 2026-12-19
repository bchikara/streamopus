'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlayerEngine } from '@/lib/edit/player/engine';
import { firstName, type Peer } from '@/lib/edit/collab';
import { followed, needsSeek, stopsFollowing } from '@/lib/edit/collabView';

/**
 * Following another editor (collab-coediting phase 2). Figma's observation
 * mode: a click on someone's avatar and this editor goes where they are
 * (their playhead, the side panel they have open) and keeps up as they move;
 * a coloured frame round the editor says so. Any action of one's own stops
 * following at once, as in Figma, so following never fights the person: a
 * click or scroll outside the follow controls, and any key (Escape always;
 * Enter or Space on an avatar or Stop is left to that button's click,
 * lib/edit/collabView.ts stopsFollowing). It
 * also stops when the person leaves. The player stays paused while
 * following; their playhead moves it.
 */

export const FOLLOW_UI = 'data-follow-ui';
const STOP_EVENTS = ['pointerdown', 'keydown', 'wheel'] as const;

interface Ins { peers: Peer[]; player: PlayerEngine | null; panels: ReadonlyArray<string>; setPanel: (id: string) => void; say: (text: string) => void }

export interface Follow { leader: Peer | null; follow: (cid: string) => void; stop: () => void }

export function useFollow({ peers, player, panels, setPanel, say }: Ins): Follow {
  const [cid, setCid] = useState<string | null>(null);
  const leader = followed(peers, cid);
  const name = useRef('');
  if (leader) name.current = leader.name;

  const stop = useCallback(() => setCid(null), []);
  const follow = useCallback((next: string) => {
    setCid((now) => (now === next ? null : next));
  }, []);

  // They left: following ends, said once.
  useEffect(() => {
    if (cid && !leader) { setCid(null); say(`${firstName(name.current)} left. You are no longer following.`); }
  }, [cid, leader, say]);

  // Their playhead moves this one; their panel opens here.
  const at = leader?.at, panel = leader?.panel;
  useEffect(() => {
    if (!cid || !player) return;
    if (player.getState().playing) player.pause();
    if (needsSeek(player.time, at)) player.seek(at as number);
  }, [cid, player, at]);
  useEffect(() => {
    if (cid && panel && panels.includes(panel)) setPanel(panel);
  }, [cid, panel, panels, setPanel]);

  // Any action of one's own stops following (the follow controls themselves excepted).
  useEffect(() => {
    if (!cid) return;
    const own = (e: Event) => {
      const el = e.target instanceof Element ? e.target : null;
      const key = e instanceof KeyboardEvent ? e.key : undefined;
      if (stopsFollowing({ type: e.type, key, inFollowUi: Boolean(el?.closest(`[${FOLLOW_UI}]`)) })) setCid(null);
    };
    for (const ev of STOP_EVENTS) window.addEventListener(ev, own, { capture: true, passive: true });
    return () => { for (const ev of STOP_EVENTS) window.removeEventListener(ev, own, { capture: true }); };
  }, [cid]);

  return { leader, follow, stop };
}
