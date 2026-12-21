'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { sourceKey, type Layer, type Scene } from '@/lib/stage/scene';
import { deviceConstraints, pickCapture } from '@/lib/stage/capture';

/**
 * Live previews of the host's own devices inside the editor, so a webcam or
 * capture card shows the real picture and every sound source moves its meter
 * (Streamlabs shows every source live). Devices start once one is chosen; a
 * screen or desktop sound starts only when asked, because the browser makes
 * you pick it each time.
 *
 * Inside the live studio (`shared`, the studio's own captured scene sources)
 * the editor opens no device at all and shows the streams the show already
 * has: a second open of the call's camera at another size made macOS cameras
 * drop frames and the stage flash black while the host edited (owner bug
 * 2026-12-20). OBS and vMix edit a running scene with the sources it already
 * runs; nothing is reopened for the editor.
 */

/** Keep one open stream per wanted device key; close the ones no longer used. */
function sync(map: Map<string, MediaStream>, wanted: string, changed: () => void) {
  const keys = wanted ? wanted.split(',') : [];
  let alive = true;
  for (const [k, s] of map) if (!keys.includes(k)) { s.getTracks().forEach((t) => t.stop()); map.delete(k); changed(); }
  for (const k of keys) {
    if (map.has(k)) continue;
    void navigator.mediaDevices?.getUserMedia(deviceConstraints(k)).then((s) => {
      if (!alive) { s.getTracks().forEach((t) => t.stop()); return; }
      map.set(k, s); changed();
    }).catch(() => undefined);
  }
  return () => { alive = false; };
}

export function useLocalSources(scenes: Scene[], shared?: Map<string, MediaStream>) {
  const devices = useRef(new Map<string, MediaStream>());
  const [screen, setScreen] = useState<MediaStream | null>(null);
  const [desktop, setDesktop] = useState<MediaStream | null>(null);
  const [, bump] = useState(0);

  // Only sources that are showing: a hidden layer's camera and mic are closed (hidden means off, not just invisible).
  const wanted = shared ? '' : Array.from(new Set(scenes.flatMap((s) => s.layers).filter((l) => l.visible).map(sourceKey).filter((k): k is string => Boolean(k) && k !== 'display' && k !== 'desktop'))).sort().join(',');
  useEffect(() => sync(devices.current, wanted, () => bump((n) => n + 1)), [wanted]);
  useEffect(() => () => { devices.current.forEach((s) => s.getTracks().forEach((t) => t.stop())); }, []);
  useEffect(() => () => screen?.getTracks().forEach((t) => t.stop()), [screen]);
  useEffect(() => () => desktop?.getTracks().forEach((t) => t.stop()), [desktop]);

  /** Returns a message when the pick gave no sound, so the inspector can say what to do. */
  const preview = useCallback(async (kind: 'display' | 'desktop'): Promise<string | null> => {
    const s = await pickCapture(kind === 'desktop');
    if (!s) return 'Nothing was shared.';
    const end = () => (kind === 'display' ? setScreen(null) : setDesktop(null));
    s.getTracks()[0]?.addEventListener('ended', end);
    if (kind === 'display') setScreen(s); else setDesktop(s);
    return s.getAudioTracks().length ? null : 'No sound was shared. Pick again and turn on “Share audio” (or “Share system audio”).';
  }, []);

  const streamOf = (l: Layer): MediaStream | null => {
    const k = sourceKey(l);
    const own = shared && k ? shared.get(k) ?? null : null;
    if (l.type === 'display') return screen ?? own;
    if (l.type === 'desktop') return desktop ?? own;
    return own ?? (k ? devices.current.get(k) ?? null : null);
  };
  /** Streams for one scene's layers, by layer id, for the renderer. */
  const forScene = (scene: Scene) => {
    const m = new Map<string, MediaStream>();
    for (const l of scene.layers) { const s = l.type === 'camera' || l.type === 'display' ? streamOf(l) : null; if (s) m.set(l.id, s); }
    return m;
  };
  /** The stream whose sound a layer carries, for the mixer's meter. */
  const audioOf = (l: Layer): MediaStream | null => { if (!l.visible) return null; const s = streamOf(l); return s && s.getAudioTracks().length ? s : null; };
  return { forScene, audioOf, preview };
}
