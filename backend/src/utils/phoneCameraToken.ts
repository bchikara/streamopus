import crypto from 'node:crypto';

/**
 * "Use your phone as a camera" in the studio (services/phoneCamera.ts).
 *
 * Two secrets, both stored only as SHA-256:
 * - the link token (`/c/<22 chars>`, 128 bits): single use, opens within
 *   PHONE_CAMERA_LINK_MINUTES, then it is spent;
 * - the device key (43 chars, 256 bits): handed to the phone that spent the
 *   link, kept in that tab, sent as X-Camera-Key on every later call.
 *
 * The phone joins LiveKit as `phone:<owner id>`, a name no account can have
 * (account identities are 24-hex ObjectIds), so it can never pass as a person.
 * Pure; checked by __checks__/phone-camera-token.check.ts.
 */

const LINK_RE = /^[A-Za-z0-9_-]{22}$/;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
const ID_RE = /^[0-9a-f]{24}$/i;

export const PHONE_CAMERA_LINK_MINUTES = 10;
const MINUTE_MS = 60_000;
export const PHONE_IDENTITY_PREFIX = 'phone:';

const hash = (kind: 'link' | 'key', value: string): string => crypto.createHash('sha256').update(`phone-camera-${kind}:${value}`).digest('hex');

export const newCameraLinkToken = (): { token: string; hash: string } => {
  const token = crypto.randomBytes(16).toString('base64url');
  return { token, hash: hash('link', token) };
};

export const newCameraKey = (): { key: string; hash: string } => {
  const key = crypto.randomBytes(32).toString('base64url');
  return { key, hash: hash('key', key) };
};

export const hashCameraLink = (token: string): string => hash('link', token);
export const hashCameraKey = (key: string): string => hash('key', key);

/** Only strings shaped like a secret reach the database (never an operator object). */
export const looksLikeCameraLink = (v: unknown): v is string => typeof v === 'string' && LINK_RE.test(v);
export const looksLikeCameraKey = (v: unknown): v is string => typeof v === 'string' && KEY_RE.test(v);

export const cameraLinkExpiry = (now: number): Date => new Date(now + PHONE_CAMERA_LINK_MINUTES * MINUTE_MS);

/** The LiveKit identity of someone's phone camera. */
export const phoneIdentity = (userId: string): string => `${PHONE_IDENTITY_PREFIX}${userId}`;

/** The owner of a phone camera identity, or null when it is not one. */
export function ownerOfPhone(identity: unknown): string | null {
  if (typeof identity !== 'string' || !identity.startsWith(PHONE_IDENTITY_PREFIX)) return null;
  const id = identity.slice(PHONE_IDENTITY_PREFIX.length);
  return ID_RE.test(id) ? id : null;
}

/**
 * The stage with each phone camera the crew put on it seated right after its
 * owner. A phone is drawn only while its owner is on stage (`ids`), or when
 * its owner is a producer (`always`, never on stage themselves).
 */
export function withPhones(ids: readonly string[], phoneOwners: readonly string[], always: readonly string[] = []): string[] {
  const out: string[] = [];
  for (const id of ids) {
    out.push(id);
    if (phoneOwners.includes(id)) out.push(phoneIdentity(id));
  }
  for (const id of phoneOwners) if (always.includes(id) && !ids.includes(id)) out.push(phoneIdentity(id));
  return out;
}

export type CameraLinkState = 'waiting' | 'connected' | 'expired' | 'revoked';

/** Revoked wins; a spent link is connected; an unspent one expires after its minutes. */
export function cameraLinkState(doc: { revokedAt?: Date | null; claimedAt?: Date | null; expiresAt: Date }, now: number): CameraLinkState {
  if (doc.revokedAt) return 'revoked';
  if (doc.claimedAt) return 'connected';
  return doc.expiresAt.getTime() <= now ? 'expired' : 'waiting';
}

/** May the link still be spent? Only once, only while waiting. */
export const claimable = (doc: { revokedAt?: Date | null; claimedAt?: Date | null; expiresAt: Date }, now: number): boolean => cameraLinkState(doc, now) === 'waiting';

/** What the phone sees for a link it cannot use, in one calm line. */
export const CAMERA_LINK_CLOSED = 'This camera link was already used, has expired or was turned off. Ask for a new code in the studio.';
export const CAMERA_ENDED = 'This phone camera was disconnected from the studio.';
