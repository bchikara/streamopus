/**
 * Limits for the editor's presence sockets (socket/handlers/editRoomHandlers.ts,
 * tracker collab-coediting). Kept apart so the numbers are found in one place.
 */

/** Presence messages a socket may send: at most BURST at once, refilled at RATE a second. */
export const PRESENCE_RATE = 8;
export const PRESENCE_BURST = 16;
/** Joins a socket may make, refilled at JOIN_RATE a second (a reconnect loop cannot hammer the database). */
export const JOIN_RATE = 1;
export const JOIN_BURST = 6;
/** Edits one socket can have open at once (one editor tab has one). */
export const MAX_EDITS_PER_SOCKET = 3;
/** People listed to a joiner. */
export const MAX_PEOPLE_LISTED = 24;
/** Longest activity word a client may send (`doing`, see utils/editPresence.ts). */
export const MAX_DOING = 24;
/** Bounds for a playhead or selection, in seconds. */
export const MAX_SECONDS = 24 * 3600;
/**
 * Presence deliveries a room may cause per second (each message goes to every
 * other tab, so a room of n costs n x (n - 1) x rate). Past it each tab's
 * playhead is sent less often, latest position kept (docs/COEDIT_LOAD.md).
 */
export const PRESENCE_ROOM_BUDGET = 2400;
/** The longest a tab's presence waits under that budget. */
export const PRESENCE_GAP_MAX_MS = 2000;
