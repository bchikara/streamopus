'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Track, type LocalTrackPublication, type Room } from 'livekit-client';
import { sourceKey, type Scene } from '@/lib/stage/scene';
import { logger } from '@/lib/logger';

/**
 * Captures the host's own scene sources (any webcam, an extra mic, a screen
 * or window) and publishes each once as a LiveKit track named `src:<key>`,
 * which the stream renderer draws into the layers that use it. Webcams and
 * mics follow the live scene; the screen needs the host to pick it (browser
 * rule), then stays until they stop it, so switching scenes never re-asks.
 */

interface Captured { stream: MediaStream; pubs: LocalTrackPublication[] }

async function publish(room: Room, key: string, stream: MediaStream): Promise<LocalTrackPublication[]> {
  const pubs: LocalTrackPublication[] = [];
  for (const t of stream.getTracks()) {
    const name = t.kind === 'audio' && key === 'display' ? 'src:display:audio' : `src:${key}`;
    pubs.push(await room.localParticipant.publishTrack(t, { name, source: Track.Source.Unknown, stopMicTrackOnMute: false }));
  }
  return pubs;
}

async function release(room: Room | null, c: Captured) {
  for (const p of c.pubs) if (p.track && room) await room.localParticipant.unpublishTrack(p.track).catch(() => undefined);
  c.stream.getTracks().forEach((t) => t.stop());
}

export function useSceneSources({ getRoom, scene, enabled }: { getRoom: () => Room | null; scene: Scene | null; enabled: boolean }) {
  const live = useRef(new Map<string, Captured>());
  const [streams, setStreams] = useState<Map<string, MediaStream>>(new Map());
  const changed = () => setStreams(new Map(Array.from(live.current, ([k, c]) => [k, c.stream])));
  const keys = enabled && scene ? Array.from(new Set(scene.layers.filter((l) => l.visible).map(sourceKey).filter((k): k is string => k !== null))).sort() : [];
  const devices = keys.filter((k) => k !== 'display').join(',');
  const needsScreen = keys.includes('display') && !live.current.has('display');

  useEffect(() => {
    const room = getRoom();
    if (!room) return;
    const want = devices ? devices.split(',') : [];
    let alive = true;
    void (async () => {
      for (const [k, c] of live.current) if (k !== 'display' && !want.includes(k)) { live.current.delete(k); await release(room, c); changed(); }
      for (const k of want) {
        if (live.current.has(k)) continue;
        const [kind, id] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
        try {
          const stream = await navigator.mediaDevices.getUserMedia(kind === 'camera' ? { video: { deviceId: { exact: id }, width: 1280, height: 720 } } : { audio: { deviceId: { exact: id } } });
          if (!alive) { stream.getTracks().forEach((t) => t.stop()); return; }
          live.current.set(k, { stream, pubs: await publish(room, k, stream) });
          changed();
        } catch (e) { logger.warn('Scene source unavailable', { key: k, error: e instanceof Error ? e.message : String(e) }); }
      }
    })();
    return () => { alive = false; };
  }, [devices, getRoom]);

  const stopScreen = useCallback(() => {
    const c = live.current.get('display');
    if (!c) return;
    live.current.delete('display');
    void release(getRoom(), c);
    changed();
  }, [getRoom]);

  const pickScreen = useCallback(async () => {
    const room = getRoom();
    if (!room) return;
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true }).catch(() => null);
    if (!stream) return;
    stream.getVideoTracks()[0]?.addEventListener('ended', stopScreen);
    live.current.set('display', { stream, pubs: await publish(room, 'display', stream) });
    changed();
  }, [getRoom, stopScreen]);

  useEffect(() => () => { const room = getRoom(); live.current.forEach((c) => void release(room, c)); live.current.clear(); }, [getRoom]);

  return { streams, needsScreen, sharingScreen: streams.has('display'), pickScreen, stopScreen };
}
