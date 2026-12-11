import mongoose from 'mongoose';
import Template from '../models/Template';
import { EditTemplate } from '../models/EditTemplate';
import User from '../models/User';
import { soundFileOf } from '../utils/editSounds';
import { sanitizeTemplateLook, type TemplateLook } from '../utils/editTemplateSchema';
import type { Scene } from '../utils/sceneSchema';
import { can, type WorkspaceRole } from '../utils/workspaceRoles';
import { currentWorkspace } from './workspaceAccess';
import { recordActivity } from './activity';

/**
 * The workspace templates library (collab-templates). Pattern: Canva's team
 * templates and Figma's team library: a member shares one of their own
 * templates with the workspace (a copy, so their private one stays theirs),
 * every member then finds it in the library and in the pickers they already
 * use (New setup, Add scenes, the editor's Templates panel), and the person
 * who shared it or an owner/admin removes it. Three kinds: a whole setup, one
 * scene preset (models/Template.ts) and the look of an edit
 * (models/EditTemplate.ts). Everything is scoped to the caller's current
 * workspace: another workspace's id answers 404, never 403.
 */

export const MAX_SHARED = 100;
export const TEMPLATE_KINDS = ['setup', 'scene', 'edit'] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];
export const isTemplateKind = (v: unknown): v is TemplateKind => typeof v === 'string' && (TEMPLATE_KINDS as readonly string[]).includes(v);

type Id = mongoose.Types.ObjectId;
const validId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) && /^[0-9a-f]{24}$/i.test(v);

interface SceneRow { _id: Id; userId: Id; kind: 'scene' | 'setup'; name: string; scenes: Scene[]; brandId?: Id | null; workspaceId?: Id | null; createdAt: Date }
interface EditRow { _id: Id; userId: Id; name: string; look: unknown; workspaceId?: Id | null; createdAt: Date; updatedAt: Date }

export interface TemplateView {
  id: string; kind: TemplateKind; name: string; by: { id: string; name: string }; at: string; mine: boolean;
  scenes?: Scene[]; brandId?: string | null; look?: TemplateLook; sceneCount?: number;
}
export interface LibraryView {
  workspace: { id: string; name: string; personal: boolean };
  canShare: boolean; canManage: boolean; shared: TemplateView[]; own: TemplateView[];
}

const sceneView = (t: SceneRow, names: Map<string, string>, me: string, full: boolean): TemplateView => ({
  id: String(t._id), kind: t.kind, name: t.name, by: { id: String(t.userId), name: names.get(String(t.userId)) ?? 'Someone' }, at: new Date(t.createdAt).toISOString(),
  mine: String(t.userId) === me, sceneCount: Array.isArray(t.scenes) ? t.scenes.length : 0, ...(full ? { scenes: t.scenes, brandId: t.brandId ? String(t.brandId) : null } : {}),
});
const editView = (t: EditRow, names: Map<string, string>, me: string): TemplateView => ({
  id: String(t._id), kind: 'edit', name: t.name, by: { id: String(t.userId), name: names.get(String(t.userId)) ?? 'Someone' }, at: new Date(t.updatedAt ?? t.createdAt).toISOString(),
  mine: String(t.userId) === me, look: sanitizeTemplateLook(t.look),
});

async function namesOf(ids: Id[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.map(String))].map((x) => new mongoose.Types.ObjectId(x));
  const users = unique.length ? await User.find({ _id: { $in: unique } }).select('name').lean<Array<{ _id: Id; name?: string }>>() : [];
  return new Map(users.map((u) => [String(u._id), u.name || 'Someone']));
}

/** The library: everything shared with the caller's current workspace, and the caller's own private templates (to share). */
export async function libraryOf(userId: string): Promise<LibraryView> {
  const { ws, role } = await currentWorkspace(userId);
  const uid = new mongoose.Types.ObjectId(userId);
  const [sharedScenes, sharedEdits, ownScenes, ownEdits] = await Promise.all([
    Template.find({ workspaceId: ws._id }).sort({ createdAt: -1 }).limit(MAX_SHARED).lean<SceneRow[]>(),
    EditTemplate.find({ workspaceId: ws._id }).sort({ updatedAt: -1 }).limit(MAX_SHARED).lean<EditRow[]>(),
    Template.find({ userId: uid, workspaceId: null }).sort({ createdAt: -1 }).lean<SceneRow[]>(),
    EditTemplate.find({ userId: uid, workspaceId: null }).sort({ updatedAt: -1 }).lean<EditRow[]>(),
  ]);
  const names = await namesOf([...sharedScenes, ...sharedEdits].map((t) => t.userId).concat(uid));
  const shared = [...sharedScenes.map((t) => sceneView(t, names, userId, true)), ...sharedEdits.map((t) => editView(t, names, userId))].sort((a, b) => b.at.localeCompare(a.at));
  const own = [...ownScenes.map((t) => sceneView(t, names, userId, false)), ...ownEdits.map((t) => ({ ...editView(t, names, userId), look: undefined }))];
  return {
    workspace: { id: String(ws._id), name: ws.name, personal: Boolean(ws.personalOf) },
    canShare: can(role, 'edit'), canManage: can(role, 'members'), shared, own,
  };
}

export type ShareResult = { ok: true; template: TemplateView } | { ok: false; status: 400 | 403 | 404 | 409; message: string };

/** The look without sounds uploaded by its maker: another member could not play them (services/soundLibrary.ts). */
function shareableLook(look: unknown): TemplateLook {
  const clean = sanitizeTemplateLook(look);
  const sounds = (clean.sounds ?? []).filter((s) => !soundFileOf(s.src));
  const { sounds: _all, ...rest } = clean;
  return sounds.length ? { ...rest, sounds } : rest;
}

async function copyIn(kind: TemplateKind, id: string, uid: Id, wsId: Id): Promise<SceneRow | EditRow | null> {
  if (kind === 'edit') {
    const t = await EditTemplate.findOne({ _id: id, userId: uid, workspaceId: null }).lean<EditRow>();
    if (!t) return null;
    const made = await EditTemplate.create({ userId: uid, projectId: null, name: t.name, look: shareableLook(t.look), workspaceId: wsId });
    return made.toObject() as unknown as EditRow;
  }
  const t = await Template.findOne({ _id: id, userId: uid, workspaceId: null, kind }).lean<SceneRow>();
  if (!t) return null;
  const made = await Template.create({ userId: uid, kind: t.kind, name: t.name, scenes: t.scenes, ...(t.brandId ? { brandId: t.brandId } : {}), workspaceId: wsId });
  return made.toObject() as unknown as SceneRow;
}

/** Shares a copy of one of the caller's own private templates with their current workspace (editors and up). */
export async function shareTemplate(userId: string, kind: unknown, id: unknown): Promise<ShareResult> {
  if (!isTemplateKind(kind) || !validId(id)) return { ok: false, status: 404, message: 'Template not found.' };
  const { ws, role } = await currentWorkspace(userId);
  if (!can(role, 'edit')) return { ok: false, status: 403, message: 'Viewers can use shared templates, not add them. Ask an admin for Editor access.' };
  const counts = await Promise.all([Template.countDocuments({ workspaceId: ws._id }), EditTemplate.countDocuments({ workspaceId: ws._id })]);
  if (counts[0] + counts[1] >= MAX_SHARED) return { ok: false, status: 409, message: `A workspace can share up to ${MAX_SHARED} templates. Remove one first.` };
  const uid = new mongoose.Types.ObjectId(userId);
  const row = await copyIn(kind, id, uid, ws._id);
  if (!row) return { ok: false, status: 404, message: 'Template not found.' };
  void recordActivity({ actorId: userId, action: 'template.shared', target: { kind: 'template', id: row._id, name: row.name }, where: { workspaceId: ws._id }, detail: kind });
  const names = await namesOf([uid]);
  return { ok: true, template: kind === 'edit' ? editView(row as EditRow, names, userId) : sceneView(row as SceneRow, names, userId, true) };
}

/**
 * May this member remove a shared template? An owner/admin, or the person who shared it while they
 * are still an editor or above (role read fresh on every call: someone downgraded to viewer or
 * removed from the workspace can no longer change the team's copy).
 */
export const mayRemove = (role: WorkspaceRole | null, makerId: string, userId: string): boolean => can(role, 'members') || (makerId === userId && can(role, 'edit'));

/** Removes a template shared with the caller's current workspace. Private copies are never touched. */
export async function removeShared(userId: string, kind: unknown, id: unknown): Promise<{ ok: true } | { ok: false; status: 403 | 404; message: string }> {
  if (!isTemplateKind(kind) || !validId(id)) return { ok: false, status: 404, message: 'Template not found.' };
  const { ws, role } = await currentWorkspace(userId);
  const filter = { _id: new mongoose.Types.ObjectId(id), workspaceId: ws._id, ...(kind === 'edit' ? {} : { kind }) };
  const row = kind === 'edit'
    ? await EditTemplate.findOne(filter).select('userId name').lean<{ _id: Id; userId: Id; name: string }>()
    : await Template.findOne(filter).select('userId name').lean<{ _id: Id; userId: Id; name: string }>();
  if (!row) return { ok: false, status: 404, message: 'Template not found.' };
  if (!mayRemove(role, String(row.userId), userId)) return { ok: false, status: 403, message: 'Only the person who shared it, or an owner or admin, can remove it.' };
  await (kind === 'edit' ? EditTemplate.deleteOne(filter) : Template.deleteOne(filter));
  void recordActivity({ actorId: userId, action: 'template.removed', target: { kind: 'template', id: row._id, name: row.name }, where: { workspaceId: ws._id }, detail: kind });
  return { ok: true };
}
