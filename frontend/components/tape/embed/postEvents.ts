/**
 * The embed's events for the page that frames it (YouTube's IFrame API
 * pattern, Vimeo's player.js): `window.parent.postMessage` with
 *   { source: 'cue-embed', event: 'ready' | 'play' | 'pause' | 'ended', embedId, live, currentTime }
 * sent to any origin ('*'): the message carries nothing private (no viewer
 * name, token or stream address), only what a framing page needs to react.
 */

export type EmbedEvent = 'ready' | 'play' | 'pause' | 'ended';

export function postEmbedEvent(embedId: string, event: EmbedEvent, extra: { live?: boolean; currentTime?: number } = {}): void {
  if (typeof window === 'undefined' || window.parent === window) return;
  try {
    window.parent.postMessage({ source: 'cue-embed', event, embedId, live: Boolean(extra.live), currentTime: Math.max(0, Math.round((extra.currentTime ?? 0) * 10) / 10) }, '*');
  } catch { /* a closed parent */ }
}
