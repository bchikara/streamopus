'use client';

import { Suspense, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { DEFAULT_LOOK, SceneRenderer } from '@/components/stage/SceneRenderer';
import { useStageRoom } from '@/lib/stage/useStageRoom';
import { useShowScene } from '@/lib/stage/useShow';
import { assetUrl } from '@/lib/stage/assets';
import { sourceKey, type Scene } from '@/lib/stage/scene';
import { MediaAudible } from '@/components/stage/SyncedMedia';
import { AnnotationLayer } from '@/components/stage/AnnotationLayer';
import { ProgramDuck, useProgramDuck } from '@/components/stage/programDuck';
import { BoardContext } from '@/components/stage/BoardView';
import { useBoardFeed } from '@/components/stage/useBoardFeed';
import { useRendererHealth } from '@/lib/stage/useRendererHealth';

/**
 * Cue's stream renderer: the page LiveKit Egress opens in headless Chrome
 * (custom template, ?url=&token=&layout=). It draws the stage and plays the
 * stage's audio; egress captures both as the live stream. It always paints a
 * background (no black frames) and tells egress to start only once it has.
 * https://docs.livekit.io/transport/media/ingress-egress/egress/custom-template/
 */

/** Mirrors backend utils/musicFilter.ts PROGRAM_LAYOUT_NO_MUSIC. */
const NO_MUSIC_LAYOUT = 'stage-nomusic';

function Audio({ stream, volume = 1 }: { stream: MediaStream; volume?: number }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => { if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream; }, [stream]);
  useEffect(() => { if (ref.current) ref.current.volume = Math.min(1, Math.max(0, volume)); }, [volume]);
  return <audio ref={ref} autoPlay />;
}

/**
 * Sound from the host's scene sources that the live scene uses, at the mixer's volume.
 * While the host talks privately their microphones (audio sources, a camera's own mic) are off air too;
 * computer and screen sound keep playing.
 */
function sceneSound(scene: Scene | null, audio: Map<string, MediaStream>, hostOffAir: boolean): Array<{ key: string; stream: MediaStream; volume: number }> {
  if (!scene) return [];
  const seen = new Set<string>();
  return scene.layers.flatMap((l) => {
    if (!l.visible || l.muted) return [];
    if (hostOffAir && (l.type === 'audio' || l.type === 'camera')) return [];
    const k = sourceKey(l);
    // Sound-only sources publish under their key; a picture's own sound under <key>:audio.
    const key = !k ? null : l.type === 'audio' || l.type === 'desktop' ? k : l.type === 'display' ? (l.props.audio ? `${k}:audio` : null) : l.type === 'camera' && l.props.audioDeviceId ? `${k}:audio` : null;
    const stream = key ? audio.get(key) : undefined;
    if (!key || !stream || seen.has(key)) return [];
    seen.add(key);
    return [{ key, stream, volume: l.volume ?? 1 }];
  });
}

function Template() {
  const params = useSearchParams();
  const view = useStageRoom(params.get('url'), params.get('token'));
  // The studio whiteboard, for the board on air and Whiteboard scene sources (LiveKit data, topic `whiteboard`).
  const board = useBoardFeed(view.room, params.get('token'));
  // The live show (lower third, moment, countdown, goal, ticker, clean feed) on top of the scene. Egress runs on synced servers, so no clock offset.
  const scene = useShowScene(view.scene, view.show, 0, view.moment, view.alert);
  // LiveKit passes the egress `layout`: 'portrait' is the 9:16 stream (1080x1920), 'square' the 1:1 one (1080x1080).
  const asked = params.get('layout') ?? params.get('format');
  const format = asked === 'portrait' || asked === 'square' ? asked : 'landscape';
  // 'stage-nomusic': the saved finished show of a take with "Keep music out" on (backend utils/musicFilter.ts).
  // Cue's music (clips played into the show, soundboards) is left out; the live stream's own egress keeps it.
  const music = asked !== NO_MUSIC_LAYOUT;
  const started = useRef(false);
  const heard = sceneSound(view.scene, view.sources.audio, view.hostOffAir);
  // The voices a ducked clip goes under: everyone on air plus the host's microphone sources (not screen or computer sound).
  const voices = useMemo(() => [...view.audio, ...heard.filter((a) => a.key.startsWith('audio:') || a.key.startsWith('camera:')).map((a) => a.stream)], [view.audio, heard]);
  const duck = useProgramDuck(voices);
  // How the page is drawing, for the studio's Health panel (lib/stage/useRendererHealth.ts).
  useRendererHealth(view.room, params.get('token'), format);

  useEffect(() => {
    if (started.current || (!view.connected && !view.failed)) return;
    started.current = true;
    // Two frames so the background and first tiles are painted before egress records.
    // eslint-disable-next-line no-console -- LiveKit Egress listens for this exact console line to begin recording
    requestAnimationFrame(() => requestAnimationFrame(() => console.log('START_RECORDING')));
  }, [view.connected, view.failed]);

  // The session ended (End for everyone): a clean empty frame, no last scene or ticker, until egress stops (studio roles audit #4).
  if (view.ended) {
    return (
      <main className="fixed inset-0" data-ended="true" style={{ background: DEFAULT_LOOK.background }}>
        <style>{'nextjs-portal{display:none!important} html,body{background:' + DEFAULT_LOOK.background + ';margin:0;overflow:hidden}'}</style>
      </main>
    );
  }

  return (
    <main className="fixed inset-0 grid place-items-center" data-music={music ? 'on' : 'off'} style={{ background: DEFAULT_LOOK.background }}>
      <style>{'nextjs-portal{display:none!important} html,body{background:' + DEFAULT_LOOK.background + ';margin:0;overflow:hidden}'}</style>
      <div className="relative w-full">
        {/* A clip played into the show is heard here, from the file on the server's clock (components/stage/SyncedMedia.tsx). */}
        <MediaAudible.Provider value={music}>
          <ProgramDuck.Provider value={duck}>
            <BoardContext.Provider value={board}>
              <SceneRenderer tiles={view.tiles} screen={view.screen} scene={scene} asset={assetUrl} sources={view.sources.video} format={format} brand={view.brand ?? undefined} output />
            </BoardContext.Provider>
          </ProgramDuck.Provider>
        </MediaAudible.Provider>
        {/* Marks drawn while presenting are placed on the 16:9 program; the 9:16 and 1:1 versions re-place layers, so they go without. */}
        {format === 'landscape' && <AnnotationLayer state={view.annot} output />}
      </div>
      {view.audio.map((s) => <Audio key={s.id} stream={s} />)}
      {heard.map((a) => <Audio key={a.key} stream={a.stream} volume={a.volume} />)}
      {music && (view.board ?? []).map((s, i) => <Audio key={s.getAudioTracks()[0]?.id ?? i} stream={s} />)}
    </main>
  );
}

export default function EgressTemplatePage() {
  return <Suspense fallback={null}><Template /></Suspense>;
}
