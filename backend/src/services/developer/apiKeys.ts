import mongoose from 'mongoose';
import { ApiKey, type IApiKey } from '../../models/ApiKey';
import User from '../../models/User';
import { currentWorkspace, loadWorkspace, workspaceRole } from '../workspaceAccess';
import { can, type WorkspaceRole } from '../../utils/workspaceRoles';
import { keyRoleCeiling, keyState, makeKey, readCreate, type KeyState } from '../../utils/apiKeyRules';
import { logger } from '../../utils/logger';
import { recordActivity } from '../activity';
import { keyCreateVerdict, SSO_KEY_MESSAGE } from '../sso/apiKeyPolicy';

/**
 * Settings > Developer: the API keys of the caller's current workspace.
 * Everyone sees their own keys; owners and admins see every key in the
 * workspace (Linear: admins can see and revoke members' keys) and manage
 * workspace keys. The full key is returned once, by create.
 */

type Id = mongoose.Types.ObjectId;
const oid = (v: string): Id => new mongoose.Types.ObjectId(v);
const KEEP_AFTER_END_MS = 90 * 86_400_000;
const MAX_ACTIVE_KEYS = 50;

export class DeveloperError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

export interface KeyView {
  id: string; name: string; kind: IApiKey['kind']; prefix: string; last4: string; scopes: string[]; role: IApiKey['role'];
  state: KeyState; expiresAt: string | null; revokedAt: string | null; createdAt: string; lastUsedAt: string | null; lastUsedCountry: string | null;
  createdBy: { id: string; name: string }; mine: boolean;
}

type KeyLean = Omit<IApiKey, keyof mongoose.Document> & { _id: Id };

function keyView(k: KeyLean, names: Map<string, string>, userId: string, now: number): KeyView {
  const iso = (d?: Date | null) => (d ? new Date(d).toISOString() : null);
  return {
    id: String(k._id), name: k.name, kind: k.kind, prefix: k.prefix, last4: k.last4, scopes: k.scopes, role: k.role,
    state: keyState(k, now), expiresAt: iso(k.expiresAt), revokedAt: iso(k.revokedAt), createdAt: new Date(k.createdAt).toISOString(),
    lastUsedAt: iso(k.lastUsedAt), lastUsedCountry: k.lastUsedCountry ?? null,
    createdBy: { id: String(k.createdBy), name: names.get(String(k.createdBy)) ?? 'Former member' }, mine: String(k.createdBy) === userId,
  };
}

async function namesOf(ids: Id[]): Promise<Map<string, string>> {
  const rows = await User.find({ _id: { $in: ids } }).select('name').lean<Array<{ _id: Id; name?: string }>>();
  return new Map(rows.map((u) => [String(u._id), u.name || 'Someone']));
}

export interface KeyList { workspace: { id: string; name: string }; role: WorkspaceRole; canWorkspaceKeys: boolean; canWrite: boolean; keys: KeyView[] }

export async function listKeys(userId: string, now = Date.now()): Promise<KeyList> {
  const { ws, role } = await currentWorkspace(userId);
  const admin = can(role, 'members');
  const filter: Record<string, unknown> = { workspaceId: ws._id, ...(admin ? {} : { createdBy: oid(userId) }) };
  const rows = await ApiKey.find(filter).sort({ createdAt: -1 }).limit(200).lean<KeyLean[]>();
  const names = await namesOf([...new Set(rows.map((r) => String(r.createdBy)))].map(oid));
  return {
    workspace: { id: String(ws._id), name: ws.name }, role, canWorkspaceKeys: admin, canWrite: keyRoleCeiling(role) === 'editor',
    keys: rows.map((r) => keyView(r, names, userId, now)),
  };
}

/** Under "Require SSO" a key is made only from an SSO sign-in; the mark stored on the key (services/sso/apiKeyPolicy.ts). */
async function ssoMark(userId: string, family: string | undefined): Promise<{ sso?: true }> {
  const v = await keyCreateVerdict(userId, family);
  if (!v.ok) throw new DeveloperError(403, SSO_KEY_MESSAGE, 'sso-required');
  return v.sso ? { sso: true } : {};
}

/** Makes a key in the current workspace; returns it once, with its view. */
/** The sign-in making the request (its refresh family, `req.user.family`): decides the key's SSO mark. */
export interface KeySession { family?: string }

export async function createKey(userId: string, body: unknown, now = Date.now(), session: KeySession = {}): Promise<{ key: KeyView; secret: string }> {
  const { ws, role } = await currentWorkspace(userId);
  const v = readCreate(body, role, now);
  if (!v.ok) throw new DeveloperError(v.status, v.message);
  const mark = await ssoMark(userId, session.family);
  const active = await ApiKey.countDocuments({ workspaceId: ws._id, revokedAt: null, $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date(now) } }] });
  if (active >= MAX_ACTIVE_KEYS) throw new DeveloperError(409, `A workspace can have ${MAX_ACTIVE_KEYS} active keys. Revoke one you no longer use.`);
  const m = makeKey();
  const row = await ApiKey.create({
    workspaceId: ws._id, createdBy: oid(userId), kind: v.value.kind, name: v.value.name, hash: m.hash, prefix: m.prefix, last4: m.last4,
    scopes: v.value.scopes, role: v.value.role, expiresAt: v.value.expiresAt,
    purgeAt: v.value.expiresAt ? new Date(v.value.expiresAt.getTime() + KEEP_AFTER_END_MS) : null, ...mark,
  });
  logger.info('API key created', { keyId: String(row._id), workspaceId: String(ws._id), kind: v.value.kind });
  logKey(userId, 'api_key.created', row);
  const names = await namesOf([oid(userId)]);
  return { key: keyView(row.toObject() as unknown as KeyLean, names, userId, now), secret: m.key };
}

/** Revoke: the maker, or an owner/admin of the key's workspace. Others get 404 (ids cannot be probed). */
export async function revokeKey(userId: string, keyId: string, now = Date.now()): Promise<void> {
  const k = mongoose.Types.ObjectId.isValid(keyId) ? await ApiKey.findById(keyId).lean<KeyLean>() : null;
  const ws = k ? await loadWorkspace(k.workspaceId) : null;
  const role = ws ? await workspaceRole(ws, userId) : null;
  const allowed = Boolean(k && role && (String(k.createdBy) === userId || can(role, 'members')));
  if (!k || !allowed) throw new DeveloperError(404, 'That key was not found.');
  if (k.revokedAt) return;
  await ApiKey.updateOne({ _id: k._id, revokedAt: null }, { $set: { revokedAt: new Date(now), revokedBy: oid(userId), purgeAt: new Date(now + KEEP_AFTER_END_MS) } });
  logger.info('API key revoked', { keyId, workspaceId: String(k.workspaceId) });
  logKey(userId, 'api_key.revoked', k);
}

/** One line in the workspace log: the key's name and permissions, never the key, its prefix or its last four. */
function logKey(userId: string, action: 'api_key.created' | 'api_key.revoked' | 'api_key.rolled', k: Pick<KeyLean, 'name' | 'kind' | 'scopes' | 'workspaceId'> & { _id: unknown }): void {
  void recordActivity({ actorId: userId, action, target: { kind: 'api_key', id: k._id, name: k.name }, where: { workspaceId: k.workspaceId }, detail: `${k.kind} key: ${k.scopes.join(', ')}` });
}

/**
 * Roll: a new key with the same name, permissions and end date, shown once;
 * the old key stops at once (GitHub "Regenerate token"). Only its maker may
 * roll it, since the new key acts as them; the maker's current role is
 * checked again as if the key were made today.
 */
export async function rollKey(userId: string, keyId: string, now = Date.now(), session: KeySession = {}): Promise<{ key: KeyView; secret: string; replaced: string }> {
  const k = mongoose.Types.ObjectId.isValid(keyId) ? await ApiKey.findById(keyId).lean<KeyLean>() : null;
  const ws = k ? await loadWorkspace(k.workspaceId) : null;
  const role = ws ? await workspaceRole(ws, userId) : null;
  if (!k || !role || (String(k.createdBy) !== userId && !can(role, 'members'))) throw new DeveloperError(404, 'That key was not found.');
  if (String(k.createdBy) !== userId) throw new DeveloperError(403, 'Only the person who made a key can roll it. Revoke it instead.');
  if (keyState(k, now) !== 'active') throw new DeveloperError(409, 'Only an active key can be rolled. Make a new key instead.');
  const v = readCreate({ name: k.name, kind: k.kind, scopes: k.scopes, expiresInDays: 'never' }, role, now);
  if (!v.ok) throw new DeveloperError(v.status, v.message);
  const mark = await ssoMark(userId, session.family);
  const m = makeKey();
  const row = await ApiKey.create({
    workspaceId: k.workspaceId, createdBy: k.createdBy, kind: k.kind, name: k.name, hash: m.hash, prefix: m.prefix, last4: m.last4,
    scopes: v.value.scopes, role: v.value.role, expiresAt: k.expiresAt ?? null, purgeAt: k.expiresAt ? new Date(k.expiresAt.getTime() + KEEP_AFTER_END_MS) : null, ...mark,
  });
  const done = await ApiKey.updateOne({ _id: k._id, revokedAt: null }, { $set: { revokedAt: new Date(now), revokedBy: oid(userId), purgeAt: new Date(now + KEEP_AFTER_END_MS) } });
  if (!done.modifiedCount) {
    await ApiKey.deleteOne({ _id: row._id });
    throw new DeveloperError(409, 'That key was revoked meanwhile. Make a new key instead.');
  }
  logger.info('API key rolled', { keyId, newKeyId: String(row._id), workspaceId: String(k.workspaceId) });
  logKey(userId, 'api_key.rolled', k);
  const names = await namesOf([oid(userId)]);
  return { key: keyView(row.toObject() as unknown as KeyLean, names, userId, now), secret: m.key, replaced: keyId };
}
