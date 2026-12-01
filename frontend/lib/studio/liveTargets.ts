/**
 * How the Go live dialog names a stream destination (security review
 * 2026-12-01): by reference only. The server keeps every ingest address and
 * stream key and resolves the reference at egress start and update (backend
 * services/liveTargets.ts). Nothing in the live client reads an address
 * with a key, or a key (checked by __checks__/no-stream-keys.check.mjs).
 *
 * - `{setupId, destinationId}`: a saved setup destination with a pasted key.
 * - `{handle}`: a short-lived name the server gave out for this show: a key
 *   typed into the dialog (POST /api/livekit/destinations) or a signed-in
 *   destination prepared on the platform (POST /api/social/live/prepare).
 */
export type TargetRef = { setupId: string; destinationId: string } | { handle: string };

/** What the server answers for a key typed into the dialog: a handle, the ingest host and "••••abcd". */
export interface RegisteredDestination { handle: string; platform: string; host: string; keyHint: string }
