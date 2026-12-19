import crypto from 'node:crypto';
import { SCIM_PAGE_DEFAULT, SCIM_PAGE_MAX } from '../config/ssoLimits';

/**
 * SCIM 2.0 (RFC 7643 / 7644) for workspace provisioning (adv-sso), the rules
 * only: token format, the request shapes Okta and Microsoft Entra send, the
 * one filter they need (`userName eq "..."`, also `externalId` and Groups'
 * `displayName`), paging and errors. services/scim/ applies them.
 *
 * Patterns: Okta's and Entra's SCIM app requirements (Entra sends
 * `"active": "False"` as a string and `Replace` with a capital R; Okta sends
 * `{op: replace, value: {active: false}}` with no path), Linear's and
 * Slack's SCIM (fixed role groups, an owner SCIM never touches).
 */

export const SCHEMA = {
  user: 'urn:ietf:params:scim:schemas:core:2.0:User',
  group: 'urn:ietf:params:scim:schemas:core:2.0:Group',
  list: 'urn:ietf:params:scim:api:messages:2.0:ListResponse',
  patch: 'urn:ietf:params:scim:api:messages:2.0:PatchOp',
  error: 'urn:ietf:params:scim:api:messages:2.0:Error',
  spConfig: 'urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig',
} as const;

export const SCIM_TOKEN_PREFIX = 'cue_scim_';
export const newScimToken = (): string => `${SCIM_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
export const scimTokenHash = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');
/** A bearer value that could be a SCIM token (anything else is refused before a lookup). */
export const looksLikeScimToken = (v: string): boolean => /^cue_scim_[A-Za-z0-9_-]{43}$/.test(v);

export interface ScimErrorBody { schemas: string[]; status: string; detail: string; scimType?: string }
export const scimError = (status: number, detail: string, scimType?: string): ScimErrorBody =>
  ({ schemas: [SCHEMA.error], status: String(status), detail, ...(scimType ? { scimType } : {}) });

// ---- Filters and paging ---------------------------------------------------

export type Filter = { attr: 'userName' | 'externalId' | 'displayName'; value: string };

/** `userName eq "a@b.com"` and friends; null = no filter; 'invalid' = a filter Cue does not support. */
export function readFilter(raw: unknown, allowed: readonly Filter['attr'][]): Filter | null | 'invalid' {
  if (raw === undefined || raw === '') return null;
  if (typeof raw !== 'string' || raw.length > 512) return 'invalid';
  const m = /^\s*([A-Za-z.]+)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(raw);
  if (!m) return 'invalid';
  const attr = allowed.find((a) => a.toLowerCase() === m[1].toLowerCase());
  if (!attr) return 'invalid';
  return { attr, value: m[2].replace(/\\(.)/g, '$1') };
}

export function readPage(q: { startIndex?: unknown; count?: unknown }): { start: number; count: number } {
  const n = (v: unknown, d: number) => { const x = Number.parseInt(String(v ?? ''), 10); return Number.isFinite(x) ? x : d; };
  return { start: Math.max(1, n(q.startIndex, 1)), count: Math.min(SCIM_PAGE_MAX, Math.max(0, n(q.count, SCIM_PAGE_DEFAULT))) };
}

// ---- Users ----------------------------------------------------------------

/** Entra sends booleans as "True"/"False". */
export function boolish(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string' && /^(true|false)$/i.test(v.trim())) return v.trim().toLowerCase() === 'true';
  return undefined;
}

const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);

export interface UserFields { userName?: string; externalId?: string; active?: boolean; givenName?: string; familyName?: string; displayName?: string }

/** A User resource body (POST, PUT), what Cue reads of it. */
export function readUserBody(body: unknown): UserFields {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = (b.name ?? {}) as Record<string, unknown>;
  const emails = Array.isArray(b.emails) ? b.emails as Array<Record<string, unknown>> : [];
  const primary = emails.find((e) => boolish(e?.primary) === true) ?? emails[0];
  const userName = str(b.userName, 320) || str(primary?.value, 320);
  return {
    ...(userName ? { userName: userName.toLowerCase() } : {}),
    ...(str(b.externalId, 255) !== undefined ? { externalId: str(b.externalId, 255) } : {}),
    ...(boolish(b.active) !== undefined ? { active: boolish(b.active) } : {}),
    ...(str(name.givenName, 80) !== undefined ? { givenName: str(name.givenName, 80) } : {}),
    ...(str(name.familyName, 80) !== undefined ? { familyName: str(name.familyName, 80) } : {}),
    ...(str(b.displayName, 80) !== undefined ? { displayName: str(b.displayName, 80) } : {}),
  };
}

const PATH_FIELD: Record<string, keyof UserFields> = {
  active: 'active', username: 'userName', externalid: 'externalId', displayname: 'displayName',
  'name.givenname': 'givenName', 'name.familyname': 'familyName',
  'emails[type eq "work"].value': 'userName', 'emails[primary eq true].value': 'userName',
};

export type PatchVerdict = { ok: true; fields: UserFields } | { ok: false; detail: string };

/** PATCH Operations for a User: add/replace by path or by a value object; other attributes are ignored, remove is refused. */
export function readUserPatch(body: unknown): PatchVerdict {
  const ops = (body as { Operations?: unknown } | null)?.Operations;
  if (!Array.isArray(ops) || !ops.length || ops.length > 50) return { ok: false, detail: 'Operations must be a non-empty list.' };
  let fields: UserFields = {};
  for (const raw of ops as Array<Record<string, unknown>>) {
    const op = String(raw?.op ?? '').toLowerCase();
    if (op !== 'add' && op !== 'replace') return { ok: false, detail: `Operation "${op || 'none'}" is not supported on users.` };
    const path = typeof raw.path === 'string' ? raw.path.trim().toLowerCase() : '';
    if (!path) { fields = { ...fields, ...readUserBody(raw.value ?? {}) }; continue; }
    const key = PATH_FIELD[path];
    if (!key) continue;
    const value = Array.isArray(raw.value) ? (raw.value[0] as { value?: unknown })?.value : raw.value;
    const read = readUserBody(key === 'givenName' || key === 'familyName' ? { name: { [key]: value } } : { [key]: value });
    fields = { ...fields, ...read };
  }
  return { ok: true, fields };
}

// ---- Groups (fixed: one per workspace role) -------------------------------

export const SCIM_GROUPS = [
  { id: 'admins', displayName: 'Cue Admins', role: 'admin' },
  { id: 'editors', displayName: 'Cue Editors', role: 'editor' },
  { id: 'viewers', displayName: 'Cue Viewers', role: 'viewer' },
] as const;
export type ScimGroup = (typeof SCIM_GROUPS)[number];
export const groupById = (id: string): ScimGroup | undefined => SCIM_GROUPS.find((g) => g.id === id);
export const groupByName = (name: string): ScimGroup | undefined => SCIM_GROUPS.find((g) => g.displayName.toLowerCase() === name.toLowerCase());

export type GroupPatch = { ok: true; add: string[]; remove: string[]; replace: string[] | null } | { ok: false; detail: string };

const memberIds = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).map((m) => (m as { value?: unknown })?.value).filter((x): x is string => typeof x === 'string').slice(0, 1000);

/** PATCH on a group: members add / remove (by path filter or value list) / replace; displayName changes are refused. */
export function readGroupPatch(body: unknown): GroupPatch {
  const ops = (body as { Operations?: unknown } | null)?.Operations;
  if (!Array.isArray(ops) || !ops.length || ops.length > 50) return { ok: false, detail: 'Operations must be a non-empty list.' };
  const out = { add: [] as string[], remove: [] as string[], replace: null as string[] | null };
  for (const raw of ops as Array<Record<string, unknown>>) {
    const op = String(raw?.op ?? '').toLowerCase();
    const path = typeof raw.path === 'string' ? raw.path.trim() : '';
    const filtered = /^members\[value eq "([^"]+)"\]$/i.exec(path);
    if (op === 'remove' && filtered) { out.remove.push(filtered[1]); continue; }
    if (!/^members$/i.test(path) && !(op !== 'remove' && !path && (raw.value as { members?: unknown })?.members)) return { ok: false, detail: 'Only group members can be changed.' };
    const ids = memberIds(path ? raw.value : (raw.value as { members?: unknown }).members);
    if (op === 'add') out.add.push(...ids);
    else if (op === 'remove') out.remove.push(...ids);
    else if (op === 'replace') out.replace = ids;
    else return { ok: false, detail: `Operation "${op || 'none'}" is not supported on groups.` };
  }
  return { ok: true, ...out };
}
