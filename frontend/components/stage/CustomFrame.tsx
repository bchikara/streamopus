'use client';

import { useRef } from 'react';
import { PACK_ORIGIN, customHostUrl } from '@/lib/packs/bridge';
import { useFrameWatch } from './useFrameWatch';

/**
 * A custom HTML/CSS widget (overlay-custom-html), drawn like an imported show
 * pack (docs/THEME_PACKS.md 5.2, backend utils/customWidgetPage.ts): Cue's host
 * page on the pack origin, `sandbox="allow-scripts"`, which frames the widget
 * page; the creator's code is posted over the bridge once the page says it is
 * listening, never put in a URL or on the app's origin. The page has no
 * network (`connect-src 'none'`), no tokens and no ids. A widget that never
 * starts, stalls or burns the main thread is quietly taken off (the same
 * watchdog as packs), so one bad widget cannot freeze the program.
 * Pattern: StreamElements custom widgets and Figma plugins (code in an
 * isolated frame, one message channel), minus their open network.
 */
export function CustomFrame({ html, title, edit }: { html: string; title: string; edit: boolean }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const sent = useRef('');
  // A changed widget starts a fresh frame (the page takes its code once).
  const restart = `${html.length}:${hashOf(html)}`;
  const state = useFrameWatch(ref, restart, () => {
    if (sent.current === restart) return;
    sent.current = restart;
    ref.current?.contentWindow?.postMessage({ cue: 1, t: 'html', html }, '*');
  });
  if (!PACK_ORIGIN) return edit ? <Note text="Custom widgets need Cue's sandbox address, which this server does not have yet." /> : null;
  if (state === 'fallback') return edit ? <Note text="This widget stopped: it took too long or used too much of the computer. Simplify it and save again." /> : null;
  return (
    <iframe
      key={restart} ref={ref} src={customHostUrl()} title={title} sandbox="allow-scripts" allow="" referrerPolicy="no-referrer"
      scrolling="no" tabIndex={-1} className="h-full w-full border-0 bg-transparent" style={{ pointerEvents: 'none', colorScheme: 'normal' }} data-custom-frame={state}
    />
  );
}

function Note({ text }: { text: string }) {
  return <div className="grid h-full w-full place-items-center bg-black/60 p-2 text-center text-[12px] text-white">{text}</div>;
}

/** A short fingerprint of the widget's code, so an edit restarts its frame. */
function hashOf(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
