'use client';

import { Suspense, useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { DEFAULT_LOOK, SceneRenderer } from '@/components/stage/SceneRenderer';
import { useStageRoom } from '@/lib/stage/useStageRoom';
import { assetUrl } from '@/lib/stage/assets';

/**
 * Cue's stream renderer: the page LiveKit Egress opens in headless Chrome
 * (custom template, ?url=&token=&layout=). It draws the stage and plays the
 * stage's audio; egress captures both as the live stream. It always paints a
 * background (no black frames) and tells egress to start only once it has.
 * https://docs.livekit.io/transport/media/ingress-egress/egress/custom-template/
 */

function Audio({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => { if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream; }, [stream]);
  return <audio ref={ref} autoPlay />;
}

function Template() {
  const params = useSearchParams();
  const view = useStageRoom(params.get('url'), params.get('token'));
  const started = useRef(false);

  useEffect(() => {
    if (started.current || (!view.connected && !view.failed)) return;
    started.current = true;
    // Two frames so the background and first tiles are painted before egress records.
    // eslint-disable-next-line no-console -- LiveKit Egress listens for this exact console line to begin recording
    requestAnimationFrame(() => requestAnimationFrame(() => console.log('START_RECORDING')));
  }, [view.connected, view.failed]);

  return (
    <main className="fixed inset-0 grid place-items-center" style={{ background: DEFAULT_LOOK.background }}>
      <style>{'nextjs-portal{display:none!important} html,body{background:' + DEFAULT_LOOK.background + ';margin:0;overflow:hidden}'}</style>
      <div className="w-full">
        <SceneRenderer tiles={view.tiles} screen={view.screen} scene={view.scene} asset={assetUrl} />
      </div>
      {view.audio.map((s) => <Audio key={s.id} stream={s} />)}
    </main>
  );
}

export default function EgressTemplatePage() {
  return <Suspense fallback={null}><Template /></Suspense>;
}
