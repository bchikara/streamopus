/**
 * A media element's play() rejects with AbortError when its source changes
 * or it is paused before playback starts. That is routine while streams
 * come and go in a call, not a failure, so callers skip logging it.
 */
export function isPlayInterrupted(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}
