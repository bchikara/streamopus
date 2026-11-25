/**
 * The photo a person's video tile shows while their camera is off (Zoom and
 * Meet show the profile picture there). It travels in the LiveKit participant
 * metadata the server writes, next to the role, so every tile (studio, guest
 * views, the stream renderer) reads the same thing and nobody can set it for
 * someone else. Pure; checked by __checks__/tile-photo.check.ts.
 *
 * Only two kinds of address ever go out: a photo Cue stores, as its served
 * path (/api/user/avatar/<uuid>.<ext>, which redirects to a short-lived
 * signed link, so the bucket address never leaves the server), and the public
 * profile photo a Google or GitHub sign-in brought. Anything else gives
 * initials.
 */

/** Where Cue serves uploaded profile photos (controllers/avatarController.ts). */
export const AVATAR_PATH = '/api/user/avatar/';
/** An uploaded photo's file name: a random uuid and the image type. */
export const AVATAR_FILE = /^[0-9a-f-]{36}\.(png|jpg|webp|gif)$/;

/** Public profile photo hosts of the sign-in providers Cue offers. */
const PUBLIC_HOSTS = [/^[a-z0-9-]+\.googleusercontent\.com$/, /^avatars\.githubusercontent\.com$/];
const MAX_LENGTH = 600;

/** The address a tile may show for this stored picture, or null for initials. */
export function tilePhotoOf(picture?: string | null): string | null {
  if (typeof picture !== 'string' || !picture || picture.length > MAX_LENGTH) return null;
  if (picture.startsWith(AVATAR_PATH)) return AVATAR_FILE.test(picture.slice(AVATAR_PATH.length)) ? picture : null;
  try {
    const url = new URL(picture);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && PUBLIC_HOSTS.some((h) => h.test(url.hostname)) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** LiveKit participant metadata: the role (the stream renderer reads it to keep producers off air) and the tile photo. */
export function participantMetadata(role: string, picture?: string | null): string {
  const photo = tilePhotoOf(picture);
  return JSON.stringify(photo ? { role, photo } : { role });
}
