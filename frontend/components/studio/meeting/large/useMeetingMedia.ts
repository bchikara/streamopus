'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { RoomEvent, Track, type Participant, type Room } from 'livekit-client';
import { NO_SLOTS, currentSpeaker, nextSlots, sameHolders, type SpeakerSlots } from '@/lib/meeting/large/speakers';
import { pageOf, pageSizeFor, stripOf, tileOrder, type MeetingView } from '@/lib/meeting/large/gallery';
import { decide, planKey, planOf } from '@/lib/meeting/large/plan';
import { meetingPolicy } from '@/lib/meeting/large/meetingPolicy';
import { receiving } from '@/lib/streaming/subscriptions';

/**
 * What a large meeting shows and therefore receives (Zoom's gallery and
 * speaker view): the page of tiles, the featured person, the strip, the
 * presented screen and the latest voices. Every change becomes one receive
 * plan (lib/meeting/large/plan.ts) that the LiveKit layer applies, so paging
 * is what changes subscriptions: the page you leave is unsubscribed.
 */

export interface MediaInput {
  getRoom: () => Room | null;
  ids: readonly string[];
  me: string;
  hands: readonly string[];
  spotlight: string | null;
  pageSize: number;
  topSpeakers: number;
}

const STATS_MS = 2000;
const STRIP = 6;

function useViewport(): { width: number; height: number } {
  const [size, setSize] = useState({ width: 1440, height: 900 });
  useEffect(() => {
    const read = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    read();
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, []);
  return size;
}

/** The room's speakers (server measured, subscribed or not) and who publishes a screen. */
function useRoomSignals(getRoom: () => Room | null, present: ReadonlySet<string>, topSpeakers: number) {
  const [speaking, setSpeaking] = useState<string[]>([]);
  const [slots, setSlots] = useState<SpeakerSlots>(NO_SLOTS);
  const [sharers, setSharers] = useState<string[]>([]);
  const live = useRef({ present, topSpeakers });
  live.current = { present, topSpeakers };
  const room = getRoom();
  useEffect(() => {
    if (!room) return;
    const onSpeakers = (list: Participant[]) => {
      const ids = list.filter((p) => p.identity !== room.localParticipant.identity).map((p) => p.identity);
      setSpeaking(ids);
      setSlots((prev) => { const next = nextSlots(prev, ids, live.current.present, live.current.topSpeakers, Date.now()); return sameHolders(prev, next) ? prev : next; });
    };
    const scan = () => {
      const out: string[] = [];
      room.remoteParticipants.forEach((p) => { if (p.getTrackPublication(Track.Source.ScreenShare)) out.push(p.identity); });
      setSharers((prev) => (prev.join() === out.join() ? prev : out));
    };
    scan();
    const events = [RoomEvent.TrackPublished, RoomEvent.TrackUnpublished, RoomEvent.ParticipantDisconnected, RoomEvent.ParticipantConnected] as const;
    room.on(RoomEvent.ActiveSpeakersChanged, onSpeakers);
    events.forEach((e) => room.on(e, scan));
    return () => { room.off(RoomEvent.ActiveSpeakersChanged, onSpeakers); events.forEach((e) => room.off(e, scan)); };
  }, [room]);
  // People leaving or a smaller N: settle the slots without waiting for the next speaker update.
  useEffect(() => { setSlots((prev) => { const next = nextSlots(prev, [], present, topSpeakers, Date.now()); return sameHolders(prev, next) ? prev : next; }); }, [present, topSpeakers]);
  return { speaking, slots, sharers };
}

function useReceivingStats(getRoom: () => Room | null) {
  const [stats, setStats] = useState({ video: 0, audio: 0, publishers: 0 });
  // The load test (docs/LARGE_MEETINGS.md) reads the room's receive stats through this, only when the test asked for hooks.
  useEffect(() => {
    let wanted = process.env.NODE_ENV !== 'production';
    try { wanted = wanted || localStorage.getItem('cue:e2e-hooks') === '1'; } catch { /* storage blocked: no hook */ }
    if (wanted) (window as unknown as { __cueMeetingRoom?: () => Room | null }).__cueMeetingRoom = getRoom;
  }, [getRoom]);
  useEffect(() => {
    const t = window.setInterval(() => {
      const room = getRoom();
      if (!room) return;
      const next = receiving(room);
      setStats((prev) => (prev.video === next.video && prev.audio === next.audio && prev.publishers === next.publishers ? prev : next));
    }, STATS_MS);
    return () => window.clearInterval(t);
  }, [getRoom]);
  return stats;
}

export function useMeetingMedia(i: MediaInput) {
  const viewport = useViewport();
  const [view, setView] = useState<MeetingView>('gallery');
  const [page, setPage] = useState(0);
  const [pinned, setPinned] = useState<string | null>(null);
  const present = useMemo(() => new Set(i.ids), [i.ids]);
  const { speaking, slots, sharers } = useRoomSignals(i.getRoom, present, i.topSpeakers);
  const screen = sharers[sharers.length - 1] ?? null;
  const talker = currentSpeaker(slots, speaking);
  const keep = (id: string | null) => (id && present.has(id) ? id : null);
  const featured = keep(pinned) ?? keep(i.spotlight) ?? keep(talker) ?? i.ids.find((id) => id !== i.me) ?? i.me;
  const joinedAt = useMemo(() => Object.fromEntries(i.ids.map((id, n) => [id, n])), [i.ids]);
  const order = useMemo(() => tileOrder({ ids: i.ids, me: i.me, featured: keep(pinned) ?? keep(i.spotlight), hands: i.hands, joinedAt }),
    // keep() reads `present`, which follows i.ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [i.ids, i.me, pinned, i.spotlight, i.hands, joinedAt]);
  const perPage = pageSizeFor(viewport.width, viewport.height, i.pageSize);
  const shown = pageOf(order, page, perPage);
  // A presented screen takes the stage: speaker view with the screen big (Zoom, Meet).
  const effective: MeetingView = screen ? 'speaker' : view;
  const strip = useMemo(() => stripOf(order, slots.holders, screen ? null : featured, STRIP), [order, slots.holders, screen, featured]);
  const visible = effective === 'speaker' ? [...strip, ...(screen ? [] : [featured])] : shown.ids;
  const plan = planOf({ view: effective, visible: visible.filter((id) => id !== i.me), featured: featured === i.me ? null : featured, screen, audible: slots.holders });
  const key = planKey(plan);
  const planRef = useRef(plan);
  planRef.current = plan;
  useEffect(() => { const p = planRef.current; meetingPolicy.set((id, kind, source) => decide(p, id, kind, source)); }, [key]);
  useEffect(() => () => meetingPolicy.set(null), []);
  const stats = useReceivingStats(i.getRoom);
  return {
    view: effective, chosenView: view, setView, page: shown.page, pages: shown.pages, setPage, perPage,
    pageIds: shown.ids, order, featured, strip, screen, pinned, setPinned, speaking, voices: slots.holders, stats, total: i.ids.length,
  };
}

export type MeetingMedia = ReturnType<typeof useMeetingMedia>;
