'use client';

import { useEffect, useState } from 'react';
import { RoomEvent, type Room } from 'livekit-client';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { useLiveStatus } from '@/hooks/useLiveStatus';
import { readMeta, type Meta } from '@/lib/stage/useStageRoom';
import { viewerViewAvailable } from './viewerFeed';

/**
 * What a guest needs to draw "What viewers see", read-only and minimal:
 *
 * - The picture comes from the LiveKit room metadata, the same payload the
 *   stream renderer (app/egress) draws from: on-stage people and seats, the
 *   resolved on-air scene, brand and show. Every participant already receives
 *   it, it is pushed on every change, and it carries no scene list, guest
 *   rules or producer ids, so it stays independent of the guests' stage-state
 *   projection.
 * - Whether a program is on air comes from GET /api/sessions/:id/program
 *   (stream open, or a take that records the finished show), asked again
 *   whenever the stream or the take starts or stops. It also gives the
 *   server clock, so a show countdown matches the stream.
 */

export interface ViewerFeed { available: boolean; meta: Meta; offset: number }

const EMPTY = readMeta(undefined);

async function fetchProgram(sessionId: string): Promise<{ onAir: boolean; offset: number } | null> {
  const token = localStorage.getItem('token');
  const res = await fetch(`${API_BASE_URL}/api/sessions/${encodeURIComponent(sessionId)}/program`, {
    credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { onAir?: unknown; serverNow?: unknown };
  return { onAir: body.onAir === true, offset: typeof body.serverNow === 'number' ? body.serverNow - Date.now() : 0 };
}

function useRoomMeta(room: Room | null): Meta {
  const [meta, setMeta] = useState<Meta>(EMPTY);
  useEffect(() => {
    if (!room) return;
    const read = () => setMeta(readMeta(room.metadata));
    read();
    room.on(RoomEvent.RoomMetadataChanged, read);
    return () => { room.off(RoomEvent.RoomMetadataChanged, read); };
  }, [room]);
  return meta;
}

export function useViewerFeed({ sessionId, room, recording }: { sessionId: string; room: Room | null; recording: boolean }): ViewerFeed {
  const { live } = useLiveStatus(sessionId, true);
  const meta = useRoomMeta(room);
  const [program, setProgram] = useState({ onAir: false, offset: 0 });

  useEffect(() => {
    if (!live && !recording) { setProgram((p) => (p.onAir ? { ...p, onAir: false } : p)); return; }
    let alive = true;
    fetchProgram(sessionId)
      .then((p) => { if (alive && p) setProgram(p); })
      .catch((e: unknown) => logger.warn('Program state unavailable', { error: e instanceof Error ? e.message : String(e) }));
    return () => { alive = false; };
  }, [sessionId, live, recording]);

  return { available: viewerViewAvailable({ live, recording, programOnAir: program.onAir }) && Boolean(meta.scene), meta, offset: program.offset };
}

/** The guest's switch: off by default, and off again whenever the program stops going out. */
export function useViewerToggle(feed: ViewerFeed): { on: boolean; toggle: () => void } {
  const [wanted, setWanted] = useState(false);
  useEffect(() => { if (!feed.available) setWanted(false); }, [feed.available]);
  return { on: wanted && feed.available, toggle: () => setWanted((v) => !v) };
}
