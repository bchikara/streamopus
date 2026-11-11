'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Scene } from '@/lib/stage/scene';

/**
 * Live previews of the host's own devices inside the editor, so a webcam
 * source shows the real camera while it is being placed (Streamlabs shows
 * every source live). Cameras start once one is chosen; the screen preview
 * starts only when asked, because the browser makes you pick it each time.
 */
/** Keep one open stream per wanted device id; close the ones no longer used. */
function sync(map: Map<string, MediaStream>, wanted: string, constraints: (id: string) => MediaStreamConstraints, changed: () => void) {
  const ids = wanted ? wanted.split(',') : [];
  let alive = true;
  for (const [id, s] of map) if (!ids.includes(id)) { s.getTracks().forEach((t) => t.stop()); map.delete(id); }
  for (const id of ids) {
    if (map.has(id)) continue;
    void navigator.mediaDevices?.getUserMedia(constraints(id)).then((s) => {
      if (!alive) { s.getTracks().forEach((t) => t.stop()); return; }
      map.set(id, s); changed();
    }).catch(() => undefined);
  }
  return () => { alive = false; };
}

export function useLocalSources(scenes: Scene[]) {
  const cams = useRef(new Map<string, MediaStream>());
  const mics = useRef(new Map<string, MediaStream>());
  const [screen, setScreen] = useState<MediaStream | null>(null);
  const [, bump] = useState(0);

  const devices = (type: 'camera' | 'audio') => Array.from(new Set(scenes.flatMap((s) => s.layers).filter((l) => l.type === type && l.props.deviceId).map((l) => String(l.props.deviceId)))).sort().join(',');
  const wantedCams = devices('camera');
  const wantedMics = devices('audio');
  useEffect(() => sync(cams.current, wantedCams, (id) => ({ video: { deviceId: { exact: id }, width: 1280, height: 720 } }), () => bump((n) => n + 1)), [wantedCams]);
  useEffect(() => sync(mics.current, wantedMics, (id) => ({ audio: { deviceId: { exact: id } } }), () => bump((n) => n + 1)), [wantedMics]);
  useEffect(() => () => { [cams.current, mics.current].forEach((m) => m.forEach((s) => s.getTracks().forEach((t) => t.stop()))); }, []);
  useEffect(() => () => screen?.getTracks().forEach((t) => t.stop()), [screen]);

  const previewScreen = useCallback(async () => {
    const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }).catch(() => null);
    if (!s) return;
    s.getVideoTracks()[0]?.addEventListener('ended', () => setScreen(null));
    setScreen(s);
  }, []);

  /** Streams for one scene's layers, by layer id, for the renderer. */
  const forScene = (scene: Scene) => {
    const m = new Map<string, MediaStream>();
    for (const l of scene.layers) {
      if (l.type === 'camera') { const s = cams.current.get(String(l.props.deviceId)); if (s) m.set(l.id, s); }
      if (l.type === 'display' && screen) m.set(l.id, screen);
    }
    return m;
  };
  /** The stream whose sound a layer carries, for the mixer's meter. */
  const audioOf = (l: Scene['layers'][number]): MediaStream | null =>
    l.type === 'audio' ? mics.current.get(String(l.props.deviceId)) ?? null : l.type === 'display' ? screen : null;
  return { forScene, previewScreen, audioOf };
}
