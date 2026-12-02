import { createHash, randomBytes } from 'crypto';
import type { WorkspaceRole } from './workspaceRoles';

/**
 * Public API keys, the rules only (no database): the key format, what is
 * stored (a SHA-256 and a short prefix, never the key), the scopes, who may
 * make which kind of key, expiry choices, and what a key may do on a given
 * request. services/developer/apiKeys.ts and middleware/apiKeyAuth.ts apply
 * them; __checks__/api-key-rules.check.ts pins them.
 *
 * Pattern: Stripe restricted keys (per-resource read/write scopes, shown
 * once, prefix + last four afterwards) and Vercel tokens (scoped to one team,
 * expiry chosen at creation, 90 days by default).
 */

export const KEY_PREFIX = 'cue_live_';
const SECRET_BYTES = 32;
/** cue_live_ + 43 base64url characters. */
const KEY_PATTERN = /^cue_live_[A-Za-z0-9_-]{43}$/;

export const API_SCOPES = [
  'shows:read', 'sessions:read', 'recordings:read', 'transcripts:read', 'clips:read', 'posts:read', 'posts:write', 'webhooks:manage',
] as const;
export type ApiScope = (typeof API_SCOPES)[number];

/** Scopes that change something; a viewer key can never hold them. */
export const WRITE_SCOPES: readonly ApiScope[] = ['posts:write', 'webhooks:manage'];
/** Scopes only owners and admins may give a key: a webhook sends workspace data to an address outside Cue. */
export const ADMIN_SCOPES: readonly ApiScope[] = ['webhooks:manage'];

export const isApiScope = (v: unknown): v is ApiScope => typeof v === 'string' && (API_SCOPES as readonly string[]).includes(v);

/** personal: acts for its maker, seen by them (and owners/admins). workspace: made by an owner/admin for an integration, managed by owners/admins. */
export type KeyKind = 'personal' | 'workspace';
/** The most a key may ever do: read only, or also write. */
export type KeyRole = 'viewer' | 'editor';

export const EXPIRY_DAYS = [7, 30, 90, 365] as const;
export const DEFAULT_EXPIRY_DAYS = 90;
const DAY_MS = 86_400_000;

/** A new key: the full secret (shown once), and what is stored about it. */
export interface NewKeyMaterial { key: string; hash: string; prefix: string; last4: string }

export function makeKey(bytes: Buffer = randomBytes(SECRET_BYTES)): NewKeyMaterial {
  const key = `${KEY_PREFIX}${bytes.toString('base64url')}`;
  return { key, hash: hashKey(key), prefix: key.slice(0, KEY_PREFIX.length + 4), last4: key.slice(-4) };
}

/** What is stored and looked up: the key has 256 random bits, so a plain SHA-256 cannot be reversed or guessed. */
export const hashKey = (key: string): string => createHash('sha256').update(key).digest('hex');

export const looksLikeKey = (v: unknown): v is string => typeof v === 'string' && KEY_PATTERN.test(v);

/** The key from `Authorization: Bearer cue_live_...`; null for anything else (a sign-in token is not a key). */
export function keyFromHeader(header: unknown): string | null {
  if (typeof header !== 'string') return null;
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return m && looksLikeKey(m[1]) ? m[1] : null;
}

const RANK: Record<WorkspaceRole, number> = { viewer: 0, editor: 1, admin: 2, owner: 3 };

/** The highest key role a member may give: viewers make read-only keys, everyone else read and write. */
export const keyRoleCeiling = (role: WorkspaceRole): KeyRole => (RANK[role] >= RANK.editor ? 'editor' : 'viewer');

export interface CreateInput { name: string; kind: KeyKind; scopes: ApiScope[]; role: KeyRole; expiresAt: Date | null }
export type CreateVerdict = { ok: true; value: CreateInput } | { ok: false; status: 400 | 403; message: string };

const bad = (message: string): CreateVerdict => ({ ok: false, status: 400, message });
const refused = (message: string): CreateVerdict => ({ ok: false, status: 403, message });

function readExpiry(raw: unknown, now: number): Date | null | 'bad' {
  if (raw === null || raw === 'never') return null;
  const days = raw === undefined ? DEFAULT_EXPIRY_DAYS : Number(raw);
  return (EXPIRY_DAYS as readonly number[]).includes(days) ? new Date(now + days * DAY_MS) : 'bad';
}

/**
 * The create form, checked: a name, at least one known scope, an expiry from
 * the list (or never), and only what the maker's role allows. A key's role
 * follows its scopes: write scopes make it an editor key.
 */
export function readCreate(body: unknown, makerRole: WorkspaceRole | null, now: number): CreateVerdict {
  if (!makerRole) return refused('You are not in this workspace.');
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!name || name.length > 60) return bad('Give the key a name of up to 60 characters.');
  const kind: KeyKind = b.kind === 'workspace' ? 'workspace' : 'personal';
  if (kind === 'workspace' && RANK[makerRole] < RANK.admin) return refused('Only owners and admins can make workspace keys.');
  const raw = Array.isArray(b.scopes) ? b.scopes : [];
  if (!raw.length || !raw.every(isApiScope)) return bad('Pick at least one permission from the list.');
  const scopes = API_SCOPES.filter((s) => raw.includes(s));
  const role: KeyRole = scopes.some((s) => WRITE_SCOPES.includes(s)) ? 'editor' : 'viewer';
  if (role === 'editor' && keyRoleCeiling(makerRole) === 'viewer') return refused('Viewers can make read-only keys. Ask an admin for Editor access to write.');
  if (scopes.some((s) => ADMIN_SCOPES.includes(s)) && RANK[makerRole] < RANK.admin) return refused('Only owners and admins can let a key manage webhooks.');
  const expiresAt = readExpiry(b.expiresInDays, now);
  if (expiresAt === 'bad') return bad('Pick when the key expires: 7, 30, 90 or 365 days, or never.');
  return { ok: true, value: { name, kind, scopes, role, expiresAt } };
}

export type KeyState = 'active' | 'revoked' | 'expired';

export function keyState(k: { revokedAt?: Date | null; expiresAt?: Date | null }, now: number): KeyState {
  if (k.revokedAt) return 'revoked';
  if (k.expiresAt && k.expiresAt.getTime() <= now) return 'expired';
  return 'active';
}

/**
 * What a key may do on this request: its own role, never more than its
 * maker's current role in the key's workspace (a maker demoted to viewer
 * makes their key read-only at once; one who left makes it dead).
 */
export function effectiveRole(keyRole: KeyRole, makerRole: WorkspaceRole | null): KeyRole | null {
  if (!makerRole) return null;
  return keyRole === 'editor' && keyRoleCeiling(makerRole) === 'editor' ? 'editor' : 'viewer';
}

export type ScopeVerdict = { ok: true } | { ok: false; status: 403; code: 'missing_scope' | 'read_only_key' | 'admin_required'; message: string };

/** May a key with these scopes and this effective role use an endpoint needing `scope`? */
export function scopeVerdict(scopes: readonly string[], role: KeyRole, scope: ApiScope, makerRole: WorkspaceRole | null): ScopeVerdict {
  if (!scopes.includes(scope)) return { ok: false, status: 403, code: 'missing_scope', message: `This key does not have the ${scope} permission.` };
  if (WRITE_SCOPES.includes(scope) && role !== 'editor') return { ok: false, status: 403, code: 'read_only_key', message: 'This key is read-only.' };
  if (ADMIN_SCOPES.includes(scope) && (!makerRole || RANK[makerRole] < RANK.admin)) {
    return { ok: false, status: 403, code: 'admin_required', message: 'Only keys made by an owner or admin may manage webhooks.' };
  }
  return { ok: true };
}

/** A key's last use is written at most this often (every request would be a database write). */
export const LAST_USED_EVERY_MS = 60_000;

/** The country the edge reports, or null: two letters only, never an address. */
export function countryOf(header: unknown): string | null {
  const v = Array.isArray(header) ? header[0] : header;
  return typeof v === 'string' && /^[A-Za-z]{2}$/.test(v.trim()) && v.trim().toUpperCase() !== 'XX' ? v.trim().toUpperCase() : null;
}

/** Whether a use should be written down now. */
export const shouldTouch = (lastAt: Date | null | undefined, lastCountry: string | null | undefined, country: string | null, now: number): boolean =>
  !lastAt || now - lastAt.getTime() >= LAST_USED_EVERY_MS || (country !== null && country !== (lastCountry ?? null));
