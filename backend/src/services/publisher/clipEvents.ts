/**
 * The clip render queue tells listeners when a clip's file is made or its
 * render gave up, without importing them (the Publisher starts renders, so a
 * direct import would be a cycle).
 */

type Listener = (clipId: string, ok: boolean, message?: string) => Promise<void>;
const listeners: Listener[] = [];

export function onClipFinished(fn: Listener): void {
  if (!listeners.includes(fn)) listeners.push(fn);
}

export async function clipFinished(clipId: string, ok: boolean, message?: string): Promise<void> {
  for (const fn of listeners) await fn(clipId, ok, message);
}
