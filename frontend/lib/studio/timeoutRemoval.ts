/**
 * Whether a `participant-timeout-removed` event is about this tab (backend socket/handlers/participantHandlers.ts).
 * The server removes a person when one of their sockets stays gone for the reconnect grace. That person may
 * already be back on another socket: this tab after a socket-only reconnect, or a new visit that started inside
 * the previous tab's grace. Only a removal of this very socket (or one without a socket id, from an older server)
 * sends this tab home. Pure (lib/studio/__checks__/timeout-removal.check.mjs).
 */
export function isOwnRemoval(
  data: { userId?: string; socketId?: string } | null | undefined,
  myUserId: string | null | undefined,
  mySocketId: string | null | undefined,
): boolean {
  if (!data?.userId || !myUserId || data.userId !== myUserId) return false;
  if (!data.socketId) return true;
  return Boolean(mySocketId) && data.socketId === mySocketId;
}
