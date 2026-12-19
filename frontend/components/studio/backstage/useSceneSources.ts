'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Track, type LocalTrackPublication, type Room } from 'livekit-client';
import { sourceKey, type Scene } from '@/lib/stage/scene';
import { logger } from '@/lib/logger';
import { canShareScreen, canShareSound, deviceConstraints, pickCapture } from '@/lib/stage/capture';

/**
 * Captures the host's own scene sources (any webcam, an extra mic, a screen
 * or window, game or desktop sound, a capture card with its sound) and publishes each once as a LiveKit track named `src:<key>`,
 * which the stream renderer draws into the layers that use it. Webcams and
 * mics follow the live scene; the screen needs the host to pick it (browser
 * rule), then stays until they stop it, so switching scenes never re-asks.
 */

interface Captured { stream: MediaStream; pubs: LocalTrackPublication[] }

/** Sources the browser makes the host choose by hand (screen picker), kept across scene switches. */
export const PICKED = ['display', 'desktop'] as const;
export type Picked = (typeof PICKED)[number];

async function publish(room: Room, key: string, stream: MediaStream): Promise<LocalTrackPublication[]> {
  const pubs: LocalTrackPublication[] = [];
  for (const t of stream.getTracks()) {
    // A source's sound is published next to its picture as src:<key>:audio (screen, capture card).
    const name = t.kind === 'audio' && stream.getVideoTracks().length ? `src:${key}:audio` : `src:${key}`;
    pubs.push(await room.localParticipant.publishTrack(t, { name, source: Track.Source.Unknown, stopMicTrackOnMute: false }));
  }
  return pubs;
}

/**
 * A scene's webcam that is the camera you are already on in the call: reuse a
 * copy of that track instead of opening the camera a second time (a second
 * open at another size makes macOS cameras drop frames, so the scene lagged).
 */
async function sameAsCallCamera(room: Room, key: string): Promise<MediaStream | null> {
  if (!key.startsWith('camera:')) return null;
  const [video, audio] = key.slice('camera:'.length).split('+');
  const cam = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track?.mediaStreamTrack;
  if (!cam || cam.readyState !== 'live' || cam.getSettings().deviceId !== video) return null;
  const tracks = [cam.clone()];
  if (audio) {
    const sound = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: audio }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    tracks.push(...sound.getAudioTracks());
  }
  return new MediaStream(tracks);
}

async function release(room: Room | null, c: Captured) {
  for (const p of c.pubs) if (p.track && room) await room.localParticipant.unpublishTrack(p.track).catch(() => undefined);
  c.stream.getTracks().forEach((t) => t.stop());
}

/**
 * `cameraOffDevice`: the call camera's device while you have it turned off.
 * A scene layer on that same camera is released too, so Camera off means off
 * in Program, in the stream and at the camera light (owner, 2026-11-15: it
 * stayed on in Program). Capture cards and other cameras keep running.
 */
export function useSceneSources({ getRoom, scene, enabled, cameraOffDevice }: { getRoom: () => Room | null; scene: Scene | null; enabled: boolean; cameraOffDevice?: string | null }) {
  const live = useRef(new Map<string, Captured>());
  const [streams, setStreams] = useState<Map<string, MediaStream>>(new Map());
  // Devices the scene asks for that this computer could not open (unplugged, or another computer's device).
  const [failed, setFailed] = useState<string[]>([]);
  const changed = () => setStreams(new Map(Array.from(live.current, ([k, c]) => [k, c.stream])));
  const keys = enabled && scene ? Array.from(new Set(scene.layers.filter((l) => l.visible).map(sourceKey).filter((k): k is string => k !== null))).sort() : [];
  const off = (k: string) => Boolean(cameraOffDevice) && (k === `camera:${cameraOffDevice}` || k.startsWith(`camera:${cameraOffDevice}+`));
  const devices = keys.filter((k) => !(PICKED as readonly string[]).includes(k) && !off(k)).join(',');
  const needs = PICKED.filter((k) => keys.includes(k) && !live.current.has(k));

  useEffect(() => {
    const room = getRoom();
    if (!room) return;
    const want = devices ? devices.split(',') : [];
    let alive = true;
    setFailed((f) => f.filter((k) => want.includes(k)));
    void (async () => {
      for (const [k, c] of live.current) if (!(PICKED as readonly string[]).includes(k) && !want.includes(k)) { live.current.delete(k); await release(room, c); changed(); }
      for (const k of want) {
        if (live.current.has(k)) continue;
        try {
          const stream = (await sameAsCallCamera(room, k)) ?? await navigator.mediaDevices.getUserMedia(deviceConstraints(k));
          if (!alive) { stream.getTracks().forEach((t) => t.stop()); return; }
          live.current.set(k, { stream, pubs: await publish(room, k, stream) });
          setFailed((f) => f.filter((x) => x !== k));
          changed();
        } catch (e) {
          logger.warn('Scene source unavailable', { key: k, error: e instanceof Error ? e.message : String(e) });
          if (alive) setFailed((f) => (f.includes(k) ? f : [...f, k]));
        }
      }
    })();
    return () => { alive = false; };
  }, [devices, getRoom]);

  const stop = useCallback((key: Picked) => {
    const c = live.current.get(key);
    if (!c) return;
    live.current.delete(key);
    void release(getRoom(), c);
    changed();
  }, [getRoom]);

  /** Returns a message when nothing usable was shared, for the strip to show; '' when the picker was closed, null when shared. */
  const pick = useCallback(async (key: Picked): Promise<string | null> => {
    const room = getRoom();
    if (!room) return 'Not connected yet.';
    if (!canShareScreen()) return 'This browser cannot share a screen. Use Chrome, Edge or Safari on a computer.';
    if (key === 'desktop' && !canShareSound()) return 'Game and desktop sound can only be shared from Chrome or Edge. Open the studio there to add it.';
    const stream = await pickCapture(key === 'desktop');
    if (!stream) return ''; // closed the picker: nothing to say
    if (key === 'desktop' && !stream.getAudioTracks().length) return 'No sound was shared. Choose again and turn on “Share audio”.';
    stream.getTracks()[0]?.addEventListener('ended', () => stop(key));
    live.current.set(key, { stream, pubs: await publish(room, key, stream) });
    changed();
    return null;
  }, [getRoom, stop]);

  useEffect(() => () => { const room = getRoom(); live.current.forEach((c) => void release(room, c)); live.current.clear(); }, [getRoom]);

  return { streams, failed, needs, sharing: PICKED.filter((k) => streams.has(k)), pick, stop };
}
