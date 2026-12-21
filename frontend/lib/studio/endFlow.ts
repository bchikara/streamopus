/**
 * What "End for everyone" does in the host's browser, in order, without
 * waiting on anything slow (owner P0 2026-12-20: the studio stayed on screen
 * long after End). Google Meet's "End call for everyone" leaves at once and
 * the meeting closes behind it; Riverside lands the host on the post-recording
 * screen while uploads finish. So here:
 *
 * 1. The host's own recorder is told to stop first, so its last chunk is cut
 *    while the camera and mic are still live. Never awaited: the remaining
 *    upload runs in the background from any page (RecordingProvider is
 *    app-wide and the upload tray resumes it).
 * 2. The server is told to end the session. It tells the room at once and
 *    stops the server-side recordings and streams afterwards; its answer is
 *    only logged, never waited for.
 * 3. The studio is left (LiveKit and the socket room; leaving clears the
 *    session ref, so no automatic rejoin) and the recap opens.
 *
 * Pure (no React, no aliases) so the order is checked by
 * lib/studio/__checks__/end-flow.check.mjs.
 */

export interface EndFlowDeps {
  sessionId: string | null | undefined;
  /** Sends end-session; `answered` gets the server's acknowledgement. */
  emitEnd: (sessionId: string, answered: (reply: unknown) => void) => void;
  /** Stops this browser's own take; may return the (slow) promise of the upload settling. */
  stopOwnRecording: () => Promise<unknown> | void;
  leave: () => void;
  navigate: (path: string) => void;
  log: (message: string, data: Record<string, unknown>) => void;
  now?: () => number;
}

/** Where the host lands after End: the session's recap, or Today without a session. */
export function endPathFor(sessionId: string | null | undefined): string {
  return sessionId ? `/dashboard/recap/${sessionId}` : '/dashboard';
}

export function endForEveryone(d: EndFlowDeps): void {
  const now = d.now ?? (() => Date.now());
  const t0 = now();
  try {
    const stopping = d.stopOwnRecording();
    if (stopping) stopping.catch((err: unknown) => d.log('[End] own recording did not stop cleanly', { error: String(err) }));
  } catch (err) {
    d.log('[End] own recording did not stop cleanly', { error: String(err) });
  }
  if (d.sessionId) {
    d.emitEnd(d.sessionId, (reply) => {
      const ok = typeof reply === 'object' && reply !== null && (reply as { ok?: unknown }).ok === true;
      d.log('[End] server announced the end', { ok, ms: now() - t0 });
    });
  }
  d.leave();
  const path = endPathFor(d.sessionId);
  d.navigate(path);
  d.log('[End] left the studio', { path, ms: now() - t0 });
}
