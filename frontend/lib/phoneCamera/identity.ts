/**
 * A phone used as someone's extra camera joins the video room as
 * `phone:<owner user id>` (backend utils/phoneCameraToken.ts). Pure, so
 * __checks__/phone-camera.check.mjs runs it.
 */

export const PHONE_PREFIX = 'phone:';
const ID_RE = /^[0-9a-f]{24}$/i;

export const phoneIdentity = (userId: string): string => `${PHONE_PREFIX}${userId}`;

/** The owner of a phone camera identity (or stage key), or null when it is not one. */
export function ownerOfPhone(identity: unknown): string | null {
  if (typeof identity !== 'string' || !identity.startsWith(PHONE_PREFIX)) return null;
  const id = identity.slice(PHONE_PREFIX.length);
  return ID_RE.test(id) ? id : null;
}

export const isPhoneKey = (key: string): boolean => ownerOfPhone(key) !== null;

/** What a phone camera is called on screen: "Sam's phone". */
export function phoneLabel(ownerName: string | null | undefined): string {
  const name = (ownerName ?? '').trim();
  if (!name) return 'Phone camera';
  return `${name}${/s$/i.test(name) ? '’' : '’s'} phone`;
}
