'use client';

import { useEffect, useRef } from 'react';
import type { Layer } from '@/lib/stage/scene';
import type { Brand } from '@/lib/stage/brand';
import { PACK_ORIGIN, bridgeState, newEvents, packFileUrl, packHostUrl, readFeed } from '@/lib/packs/bridge';
import { useFrameWatch } from './useFrameWatch';

/**
 * One screen of an imported show pack (a `theme` layer, docs/THEME_PACKS.md
 * 5.3), the same in the studio, the scene editor and the stream renderer
 * (/egress). The pack runs only inside `<iframe sandbox="allow-scripts">` on
 * PACK_CONTENT_ORIGIN, never on the app's origin: no cookies, storage, parent
 * DOM, network or devices (the app-store pattern of Figma plugins and
 * StreamElements widgets, minus their open network). This component is the
 * app's end of the bridge (lib/packs/bridge.ts): it sends show state and
 * events, accepts only schema-valid messages from the host frame's window,
 * and swaps a pack that does not start in 5 s, stops answering or burns the
 * main thread for its still (or loop, or a plain background), the way
 * Discord swaps a stalled animated avatar for its still frame, quietly and in
 * place.
 */

function Fallback({ layer }: { layer: Layer }) {
  const p = layer.props;
  if (p.overlay) return null;
  const still = p.still ? packFileUrl(`@pack/${String(p.key)}/${String(p.still)}`) : '';
  const loop = !still && p.loop ? packFileUrl(`@pack/${String(p.key)}/${String(p.loop)}`) : '';
  return (
    <div className="absolute inset-0" style={{ background: String(p.background || '#0A0A0A') }} data-pack-fallback>
      {/* eslint-disable-next-line @next/next/no-img-element -- the pack's own still, from the pack origin, drawn as is (also inside egress) */}
      {still && <img src={still} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />}
      {loop && <video src={loop} autoPlay muted loop playsInline className="h-full w-full object-cover" />}
    </div>
  );
}

export function PackFrame({ layer, brand }: { layer: Layer; brand?: Brand }) {
  const p = layer.props;
  const key = String(p.key ?? '');
  const slot = String(p.slot ?? '');
  const ref = useRef<HTMLIFrameElement>(null);
  const sent = useRef(new Set<string>());
  const feed = readFeed(p.feed);
  const stateMsg = JSON.stringify(bridgeState(feed, brand, String(p.palette ?? '')));
  const latest = useRef({ stateMsg, feed });
  latest.current = { stateMsg, feed };

  const post = (m: Record<string, unknown>) => ref.current?.contentWindow?.postMessage({ cue: 1, ...m }, '*');
  const flush = () => {
    post({ t: 'state', state: JSON.parse(latest.current.stateMsg) as unknown });
    for (const ev of newEvents(latest.current.feed, sent.current)) { sent.current.add(ev.id); post({ t: 'event', ...ev }); }
  };
  // A new pack or slot starts over: nothing sent yet. flush reads the latest values through refs.
  const restart = `${key}/${slot}`;
  const shown = useRef(restart);
  if (shown.current !== restart) { shown.current = restart; sent.current = new Set(); }
  const state = useFrameWatch(ref, restart, flush);

  // New show state or events: sent as they change, once the pack is ready.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (state === 'ready') flush(); }, [state, stateMsg, p.feed]);

  if (!/^[0-9a-f]{32}$/.test(key) || !PACK_ORIGIN) return null;
  return (
    <div className="absolute inset-0 overflow-hidden" data-pack-frame={state}>
      {state === 'fallback' ? <Fallback layer={layer} /> : (
        <iframe
          ref={ref} src={packHostUrl(key, slot)} title={layer.name} sandbox="allow-scripts" allow="" referrerPolicy="no-referrer"
          scrolling="no" tabIndex={-1} className="absolute inset-0 h-full w-full border-0 bg-transparent" style={{ pointerEvents: 'none', colorScheme: 'normal' }}
        />
      )}
    </div>
  );
}
