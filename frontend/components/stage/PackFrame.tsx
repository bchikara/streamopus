'use client';

import { useEffect, useRef, useState } from 'react';
import type { Layer } from '@/lib/stage/scene';
import type { Brand } from '@/lib/stage/brand';
import { BUDGET, PACK_ORIGIN, bridgeState, newEvents, packFileUrl, packHostUrl, readFeed, readHostMessage } from '@/lib/packs/bridge';
import { logger } from '@/lib/logger';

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

type FrameState = 'loading' | 'ready' | 'fallback';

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
  const [state, setState] = useState<FrameState>('loading');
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

  useEffect(() => {
    setState('loading');
    sent.current = new Set();
    let lastBeat = Date.now();
    let strikes = 0;
    let ready = false;
    const started = Date.now();
    const give = (why: string) => { logger.warn('pack frame replaced by its still', { why }); setState('fallback'); };
    const onMessage = (e: MessageEvent) => {
      const m = readHostMessage(e.data, e.origin, Boolean(ref.current) && e.source === ref.current?.contentWindow);
      if (!m) return;
      if (m.t === 'beat') { lastBeat = Date.now(); strikes = m.lag > BUDGET.lagMs ? strikes + 1 : Math.max(0, strikes - 1); }
      else if (m.t === 'perf') strikes = m.busy > BUDGET.busyMsPerSec ? strikes + 1 : strikes;
      else if (m.t === 'ready') { ready = true; setState('ready'); flush(); }
      else if (m.t === 'fail') give(m.why);
      else if (m.t === 'error') logger.warn('pack error', { message: m.message });
      if (strikes >= BUDGET.strikes) give('too-slow');
    };
    window.addEventListener('message', onMessage);
    const watch = window.setInterval(() => {
      if (!ready && Date.now() - started > BUDGET.readyMs) give('no-ready');
      else if (Date.now() - lastBeat > BUDGET.beatGapMs) give('no-beat');
    }, 1000);
    return () => { window.removeEventListener('message', onMessage); window.clearInterval(watch); };
    // flush reads the latest values through refs; the frame restarts only for a new pack or slot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, slot]);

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
