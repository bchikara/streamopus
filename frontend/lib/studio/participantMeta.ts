/**
 * What the server writes into a LiveKit participant's metadata (backend
 * utils/tilePhoto.ts participantMetadata): their role and, when they have
 * one, the photo their tile shows while the camera is off (Zoom and Meet show
 * the profile picture there). Pure, no imports: checked by
 * __checks__/tile-photo.check.mjs.
 *
 * The photo is re-checked here with the server's rules, so a tile only ever
 * loads Cue's own served photo path (/api/user/avatar/<uuid>.<ext>, a redirect
 * to a short-lived signed link) or a Google or GitHub public profile photo.
 */

export type ParticipantRole = 'host' | 'producer' | 'guest';

const AVATAR_PATH = '/api/user/avatar/';
const AVATAR_FILE = /^[0-9a-f-]{36}\.(png|jpg|webp|gif)$/;
const PUBLIC_HOSTS = [/^[a-z0-9-]+\.googleusercontent\.com$/, /^avatars\.githubusercontent\.com$/];
const MAX_LENGTH = 600;

function parse(metadata: string | undefined | null): Record<string, unknown> | null {
  if (!metadata) return null;
  try {
    const parsed: unknown = JSON.parse(metadata);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    // Metadata that is not JSON carries nothing.
    return null;
  }
}

/** A photo address a tile may load, or null for initials. */
export function safeTilePhoto(src: unknown): string | null {
  if (typeof src !== 'string' || !src || src.length > MAX_LENGTH) return null;
  if (src.startsWith(AVATAR_PATH)) return AVATAR_FILE.test(src.slice(AVATAR_PATH.length)) ? src : null;
  try {
    const url = new URL(src);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && PUBLIC_HOSTS.some((h) => h.test(url.hostname)) ? url.toString() : null;
  } catch {
    return null;
  }
}

export function readRole(metadata: string | undefined | null): ParticipantRole | null {
  const role = parse(metadata)?.role;
  return role === 'host' || role === 'producer' || role === 'guest' ? role : null;
}

/** The tile photo in a participant's metadata, or null. */
export function readPhoto(metadata: string | undefined | null): string | null {
  return safeTilePhoto(parse(metadata)?.photo);
}
