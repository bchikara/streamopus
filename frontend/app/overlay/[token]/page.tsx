'use client';

import { Suspense, useMemo } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { SceneRenderer } from '@/components/stage/SceneRenderer';
import { assetUrl } from '@/lib/stage/assets';
import { clockOffset } from '@/lib/stage/show';
import { useShowScene } from '@/lib/stage/useShow';
import { OVERLAY_SIZE, overlayFormat } from '@/lib/stage/overlay';
import { useOverlayFeed } from '@/lib/stage/useOverlayFeed';

/**
 * Overlay link page (tracker show-overlay-link): a setup's graphics for an
 * OBS / Streamlabs Desktop Browser Source, over the gamer's own capture. The
 * same renderer as the stream (/egress), fed by the server's stage state over
 * socket.io instead of LiveKit, so there are no people, cameras or sound.
 * html and body are transparent (OBS composites the page's alpha); a revoked
 * link draws nothing. ?format=portrait|square for a 9:16 or 1:1 source.
 */

// No transition: the app-wide 150 ms background-color transition (globals.css *) would fade the body
// from the dark app background to clear when this style lands after hydration, a dark flash in OBS.
const TRANSPARENT = 'nextjs-portal{display:none!important} html,body{background:transparent!important;background-color:transparent!important;transition:none!important;margin:0;overflow:hidden}';

function Overlay() {
  const params = useParams<{ token: string }>();
  const token = typeof params?.token === 'string' ? params.token : '';
  const format = overlayFormat(useSearchParams().get('format'));
  const { status, view, moment } = useOverlayFeed(token);
  // Server clock minus this one, read when each state arrives, so a countdown matches the stream.
  const offset = useMemo(() => (view ? clockOffset(view.serverNow, Date.now()) : 0), [view]);
  const scene = useShowScene(view?.scene ?? null, view?.show ?? null, offset, moment);
  const size = OVERLAY_SIZE[format];

  return (
    <main data-testid="overlay-page" data-overlay-state={status} data-overlay-live={view?.live ? 'live' : 'idle'}
      className="fixed inset-0 grid place-items-center" style={{ background: 'transparent' }}>
      <style>{TRANSPARENT}</style>
      {status === 'on' && scene && (
        <div className="w-full" style={{ maxWidth: `calc(100vh * ${size.w / size.h})` }}>
          <SceneRenderer tiles={[]} scene={scene} asset={assetUrl} format={format} brand={view?.brand ?? undefined} transparent />
        </div>
      )}
    </main>
  );
}

export default function OverlayPage() {
  return <Suspense fallback={null}><Overlay /></Suspense>;
}
