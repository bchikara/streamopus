import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { PACK_LIMITS } from '../utils/packZip';
import { can } from '../utils/workspaceRoles';
import { VIEW_ONLY_MESSAGE, canOnDoc, workspaceScope } from '../services/workspaceAccess';
import { recordActivity } from '../services/activity';
import { importPack, sameVersionMessage } from '../services/packs/importPack';
import { savePackFromSetup } from '../services/packs/buildPack';
import { setupWorkspaceId } from '../services/setupDestinations';
import { exportPack } from '../services/packs/exportPack';
import { clearTakedown, listTakedowns, mayRemovePack } from '../services/packs/takedown';
import { listedWithAccounts, refreshLiveSessions } from './setupController';
import { useImportedPack } from '../services/packs/usePack';
import { applyLook } from '../services/packLook';
import { repairUseScenes } from '../services/packs/useRepair';
import Setup from '../models/Setup';
import { isStaff } from '../services/support/supportStaff';
import type { ActivityAction } from '../utils/activityRules';
import {
  blockHash, cancelVersion, confirmVersion, deletePack, listPacks, moveSetupToLatest, packIn, setPackStatus, versionIn, versionView,
} from '../services/packs/managePacks';

/**
 * REST for imported show packs (docs/THEME_PACKS.md 3.3, 5, 7.5). Everything is
 * private to the caller's current workspace: listing, import (editors), "Add
 * to my themes", turning a pack off or on (owners and admins: takedown),
 * removal, and moving a setup to the latest version. Cue staff can block a
 * hash everywhere. Pack files themselves are served only by the pack origin.
 */

const NOT_SET_UP = 'Importing your own show packs is coming soon to Cue.';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: PACK_LIMITS.maxTotalBytes, files: 1, fields: 2 } }).single('file');

export function packUpload(req: Request, res: Response, next: NextFunction): void {
  upload(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') { res.status(413).json({ success: false, message: 'A pack can be up to 50 MB.' }); return; }
    if (error || !req.file) { res.status(400).json({ success: false, message: 'Choose one .cuepack file or a theme folder.' }); return; }
    next();
  });
}

function log(req: Request, action: ActivityAction, workspaceId: mongoose.Types.ObjectId, pack: { id: unknown; name: string }, detail?: string): void {
  void recordActivity({ actorId: String(req.user?.userId), action, target: { kind: 'pack', id: pack.id, name: pack.name }, where: { workspaceId }, ...(detail ? { detail } : {}) });
}

async function scopeFor(req: Request, res: Response, action: 'view' | 'edit' | 'members') {
  if (!env.PACK_CONTENT_ORIGIN) { res.status(503).json({ success: false, code: 'not-set-up', message: NOT_SET_UP }); return null; }
  const scope = await workspaceScope(String(req.user?.userId));
  if (!can(scope.role, action)) {
    res.status(403).json({ success: false, message: action === 'members' ? 'Only the workspace owner and admins can turn packs off or on.' : VIEW_ONLY_MESSAGE });
    return null;
  }
  return scope;
}

/** What the list tells this person they may do: owners and admins turn packs off and on and see takedowns; `removable` is per pack. */
const viewerOf = (req: Request, role: Parameters<typeof can>[0]) => ({ userId: String(req.user?.userId), manager: can(role, 'members') });

export const getPacks = async (req: Request, res: Response): Promise<void> => {
  const scope = await scopeFor(req, res, 'view');
  if (!scope) return;
  const viewer = viewerOf(req, scope.role);
  res.json({ success: true, packs: await listPacks(scope.ws._id, viewer), origin: env.PACK_CONTENT_ORIGIN, can: { manage: viewer.manager, edit: can(scope.role, 'edit') } });
};

/** `.cuepack` of a pack of this workspace (editors): its own files and a pack.json made from its manifest, no keys or ids. */
export const getPackExport = async (req: Request, res: Response): Promise<void> => {
  const scope = await scopeFor(req, res, 'edit');
  if (!scope) return;
  const pack = await packIn(scope.ws._id, req.params.packId);
  if (!pack) { res.status(404).json({ success: false, message: 'Pack not found.' }); return; }
  const r = await exportPack(pack, req.query.version);
  if (!r.ok) { res.status(r.status).json({ success: false, message: r.message }); return; }
  log(req, 'pack.exported', scope.ws._id, { id: pack._id, name: pack.name });
  res.set('Content-Type', 'application/zip').set('Content-Disposition', `attachment; filename="${r.name}"`).set('Access-Control-Expose-Headers', 'Content-Disposition').set('Cache-Control', 'no-store').set('X-Content-Type-Options', 'nosniff').send(r.body);
};

export const postImport = async (req: Request, res: Response): Promise<void> => {
  const scope = await scopeFor(req, res, 'edit');
  if (!scope || !req.file) return;
  try {
    const r = await importPack({ buffer: req.file.buffer, userId: String(req.user?.userId), workspaceId: scope.ws._id });
    if (!r.ok) { res.status(r.status).json({ success: false, message: r.message, problems: r.problems }); return; }
    res.status(201).json({ success: true, import: { ...versionView(r.version), packId: String(r.version.packId), packName: r.packName, newVersionOf: r.isNewVersionOf } });
  } catch (error) {
    logger.error('Pack import failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not import the pack. Try again.' });
  }
};

/**
 * "Save as pack" from the scene editor (docs/THEME_PACKS.md 13): editors of the
 * workspace, from a setup they may edit that lives in this same workspace.
 * Body: the builder's choices (utils/packBuildRequest.ts); the scenes are read
 * from the saved setup. Answers the new version and the workspace's packs.
 */
export const postBuild = async (req: Request, res: Response): Promise<void> => {
  const scope = await scopeFor(req, res, 'edit');
  if (!scope) return;
  try {
    const setupId = typeof req.body?.setupId === 'string' && mongoose.Types.ObjectId.isValid(req.body.setupId) ? req.body.setupId : null;
    const setup = setupId ? await Setup.findById(setupId) : null;
    const userId = String(req.user?.userId);
    if (!setup || !(await canOnDoc(userId, setup, 'edit')) || (await setupWorkspaceId(setup)) !== String(scope.ws._id)) { res.status(404).json({ success: false, message: 'Setup not found in this workspace.' }); return; }
    const r = await savePackFromSetup({ setup, userId, ws: scope.ws._id, body: req.body });
    if (!r.ok) { res.status(r.status).json({ success: false, message: r.message }); return; }
    log(req, r.isNew ? 'pack.built' : 'pack.version_added', scope.ws._id, { id: r.pack._id, name: r.pack.name }, `version ${r.version.version}`);
    res.status(201).json({ success: true, version: versionView(r.version), packId: String(r.pack._id), packs: await listPacks(scope.ws._id, viewerOf(req, scope.role)) });
  } catch (error) {
    logger.error('Pack build failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the pack. Try again.' });
  }
};

export const confirmImport = async (req: Request, res: Response): Promise<void> => {
  const scope = await scopeFor(req, res, 'edit');
  if (!scope) return;
  const v = await versionIn(scope.ws._id, req.params.versionId);
  if (!v) { res.status(404).json({ success: false, message: 'That import has expired. Import the pack again.' }); return; }
  const wasPending = v.status === 'pending';
  const done = await confirmVersion(v);
  if (done === 'taken') { res.status(409).json({ success: false, message: sameVersionMessage(v.manifest.name, v.version) }); return; }
  if (wasPending) log(req, done.seq > 1 ? 'pack.version_added' : 'pack.imported', scope.ws._id, { id: done.packId, name: done.manifest.name }, `version ${done.version}`);
  res.json({ success: true, packs: await listPacks(scope.ws._id, viewerOf(req, scope.role)) });
};

export const cancelImport = async (req: Request, res: Response): Promise<void> => {
  const scope = await scopeFor(req, res, 'edit');
  if (!scope) return;
  const v = await versionIn(scope.ws._id, req.params.versionId);
  if (v) await cancelVersion(v);
  res.json({ success: true });
};

export const setStatus = (on: boolean) => async (req: Request, res: Response): Promise<void> => {
  const scope = await scopeFor(req, res, 'members');
  if (!scope) return;
  const pack = await packIn(scope.ws._id, req.params.packId);
  if (!pack) { res.status(404).json({ success: false, message: 'Pack not found.' }); return; }
  await setPackStatus(pack, on, String(req.user?.userId));
  log(req, on ? 'pack.enabled' : 'pack.disabled', scope.ws._id, { id: pack._id, name: pack.name });
  res.json({ success: true, packs: await listPacks(scope.ws._id, viewerOf(req, scope.role)) });
};

export const removePack = async (req: Request, res: Response): Promise<void> => {
  const scope = await scopeFor(req, res, 'edit');
  if (!scope) return;
  const pack = await packIn(scope.ws._id, req.params.packId);
  if (!pack) { res.status(404).json({ success: false, message: 'Pack not found.' }); return; }
  // A pack an owner or admin turned off is removed only by an owner or admin (its takedown stays either way, services/packs/takedown.ts).
  if (!mayRemovePack({ manager: can(scope.role, 'members'), importer: String(pack.userId) === String(req.user?.userId), status: pack.status })) {
    res.status(403).json({ success: false, message: pack.status === 'disabled' ? 'This pack was turned off. Only the owner or an admin can remove it.' : 'Only the person who imported it, the owner or an admin can remove this pack.' });
    return;
  }
  await deletePack(pack);
  log(req, 'pack.deleted', scope.ws._id, { id: pack._id, name: pack.name });
  res.json({ success: true, packs: await listPacks(scope.ws._id, viewerOf(req, scope.role)) });
};

export const updateSetupToLatest = async (req: Request, res: Response): Promise<void> => {
  const scope = await scopeFor(req, res, 'edit');
  if (!scope) return;
  const pack = await packIn(scope.ws._id, req.params.packId);
  const setupId = typeof req.body?.setupId === 'string' && mongoose.Types.ObjectId.isValid(req.body.setupId) ? new mongoose.Types.ObjectId(req.body.setupId) : null;
  const setup = setupId ? await Setup.findById(setupId) : null;
  if (!pack || !setup || !(await canOnDoc(String(req.user?.userId), setup, 'edit'))) { res.status(404).json({ success: false, message: 'Pack or setup not found.' }); return; }
  // Pack-tagged scenes (made or repaired by the server) update through the look rules, like "Review update".
  await repairUseScenes(setup);
  if ((setup.scenes as unknown as Array<{ pack?: { id?: string } }>).some((x) => x.pack?.id === pack.slug)) {
    const done = await applyLook(setup, { mode: 'update', packId: pack.slug });
    if (!done.ok) { res.status(done.status).json({ success: false, message: done.message }); return; }
    const version = (done.setup.scenes as unknown as Array<{ pack?: { id?: string; version?: string } }>).find((x) => x.pack?.id === pack.slug)?.pack?.version ?? '';
    log(req, 'pack.setup_updated', scope.ws._id, { id: pack._id, name: pack.name }, `${setup.name} to ${version}`);
    res.json({ success: true, changed: done.summary?.restyled.length ?? 0, version });
    return;
  }
  const r = await moveSetupToLatest(pack, setup._id as mongoose.Types.ObjectId);
  if (!r) { res.status(409).json({ success: false, message: 'This pack has no version to update to.' }); return; }
  if (r.changed) {
    await refreshLiveSessions(String(setup._id), String(setup.userId), setup.isDefault);
    log(req, 'pack.setup_updated', scope.ws._id, { id: pack._id, name: pack.name }, `${setup.name} to ${r.version}`);
  }
  res.json({ success: true, changed: r.changed, version: r.version });
};

/** Cue staff only (SUPPORT_STAFF_IDS / ADMIN_USER_ID): block a pack hash everywhere. */
export const blockPackHash = async (req: Request, res: Response): Promise<void> => {
  if (!isStaff(req.user?.userId)) { res.status(404).json({ success: false, message: 'Not found' }); return; }
  const sha = typeof req.body?.sha256 === 'string' ? req.body.sha256.toLowerCase() : '';
  if (!/^[0-9a-f]{64}$/.test(sha)) { res.status(400).json({ success: false, message: 'Give the sha256 of the pack or one of its files.' }); return; }
  const versions = await blockHash(sha, typeof req.body?.reason === 'string' ? req.body.reason : '', String(req.user?.userId));
  logger.warn('Pack hash blocked by staff', { by: req.user?.userId, versions });
  res.json({ success: true, versions });
};

/** Takedowns of this workspace that outlive their pack (owners and admins). */
export const getTakedowns = async (req: Request, res: Response): Promise<void> => {
  const scope = await scopeFor(req, res, 'members');
  if (!scope) return;
  res.json({ success: true, takedowns: await listTakedowns(scope.ws._id) });
};

export const removeTakedown = async (req: Request, res: Response): Promise<void> => {
  const scope = await scopeFor(req, res, 'members');
  if (!scope) return;
  if (!(await clearTakedown(scope.ws._id, req.params.id))) { res.status(404).json({ success: false, message: 'Takedown not found.' }); return; }
  res.json({ success: true });
};

/**
 * "Use" on an imported pack (editors): the server makes the setup and its kit
 * from the stored version, tagged like a look change (services/packs/usePack.ts).
 * Body: `{palette?, name?}`; nothing else is read.
 */
export const useImported = async (req: Request, res: Response): Promise<void> => {
  const scope = await scopeFor(req, res, 'edit');
  if (!scope) return;
  try {
    const r = await useImportedPack({ ws: scope.ws._id, userId: String(req.user?.userId), filter: scope.filter, versionId: req.params.versionId, palette: req.body?.palette, name: req.body?.name });
    if (!r.ok) { res.status(r.status).json({ success: false, message: r.message }); return; }
    void recordActivity({ actorId: String(req.user?.userId), action: 'setup.created', target: { kind: 'setup', id: r.setup._id, name: r.setup.name }, where: { doc: { userId: r.setup.userId, workspaceId: r.setup.workspaceId } }, detail: 'from a show pack' });
    res.status(201).json({ success: true, setup: await listedWithAccounts(r.setup), brand: r.brand });
  } catch (error) {
    logger.error('Use pack failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not make the setup. Try again.' });
  }
};
