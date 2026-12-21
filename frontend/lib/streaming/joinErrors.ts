/**
 * How a studio join can fail, kept apart so the studio can say what really happened.
 *
 * Owner bug 2026-12-20: a camera that would not start after the room connected made the whole join throw.
 * The studio treated that as a dropped call: it rejoined every few seconds, each rejoin closing the
 * previous connection (LiveKit logged `closedByClient` right after each join), the host's tile said
 * "Camera unavailable" and the indicator stayed on "Joining" forever. Now:
 *  - a device that fails is reported on its own (LiveKitCallbacks.onDeviceFailed) and the call stays up;
 *  - only a failure to reach the video server is a RoomConnectError, which the studio shows as
 *    "Can't reach the video server" with Try again.
 */

export class RoomConnectError extends Error {
  readonly reason: Error;
  /** The LiveKit address the token named ('' when the token itself could not be fetched). */
  readonly wsUrl: string;

  constructor(cause: Error, wsUrl: string) {
    super(`Could not reach the video server${wsUrl ? ` at ${wsUrl}` : ''}: ${cause.message}`);
    this.name = 'RoomConnectError';
    this.reason = cause;
    this.wsUrl = wsUrl;
  }
}

export function asError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

export type DeviceFailure = 'blocked' | 'busy';

/** Permission refused is 'blocked' (site settings fix it); anything else (in use, unplugged, hardware) is 'busy'. */
export function deviceFailureOf(err: Error): DeviceFailure {
  return err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError' || err.name === 'SecurityError' ? 'blocked' : 'busy';
}
