import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Setup, { defaultFormat, type ISetup, type ISetupDestination } from '../models/Setup';
import { targetHost } from '../services/liveView';
import { accountsOf, buildDestinations, destinationView, setupWorkspaceId, type AccountBrief } from '../services/setupDestinations';
import { logger } from '../utils/logger';
import { isSetUp, notSetUpMessage, socialConfig } from '../services/social/config';
import { deleteNotesOfSetup } from '../services/slideNotes';
import { recordActivity } from '../services/activity';
import Session from '../models/Session';
import Brand from '../models/Brand';
import { getIOSafe } from '../services/socketService';
import { broadcastStage } from '../services/stageState';
import { defaultScenes, sanitizeScenes } from '../utils/sceneSchema';
import { keepOwnPackRefs } from '../services/packs/setupLayers';
import { repairListed } from '../services/packs/useRepair';
import { refreshOverlay } from '../services/overlayLink';
import { actionFor, canOnDoc, homeFilter, sameHome, VIEW_ONLY_MESSAGE, workspaceScope } from '../services/workspaceAccess';
import { can } from '../utils/workspaceRoles';

/**
 * Setups: saved go-live kits (destinations + quality). Keys are encrypted at
 * rest and never leave the server (security review 2026-12-01): the editor
 * shows the last four characters, and `use` names each destination by
 * reference for the Go live dialog, which the server resolves at egress
 * start and update (services/liveTargets.ts). A signed-in destination
 * (services/setupDestinations.ts) has no key: the Go live dialog asks the
 * server to set it up on the platform (POST /api/social/live/prepare).
 * The ingest URL is shown only to people who may edit the setup.
 */

function listed(s: ISetup, accounts: Map<string, AccountBrief> = new Map(), canEdit = true) {
  return {
    id: String(s._id), name: s.name, isDefault: s.isDefault, quality: s.quality,
    lastUsedAt: s.lastUsedAt ?? null,
    scenes: Array.isArray(s.scenes) && s.scenes.length ? s.scenes : defaultScenes(),
    scenesRev: s.scenesRev ?? 0,
    brandId: s.brandId ? String(s.brandId) : null,
    destinations: s.destinations.map((d) => destinationView(d, accounts, canEdit)),
  };
}

/** The studio's setup picker: names, platforms and how many scenes (picking one with scenes makes them the session's). */
const brief = (s: ISetup) => ({ id: String(s._id), name: s.name, isDefault: s.isDefault, scenes: Array.isArray(s.scenes) ? s.scenes.length : 0, destinations: s.destinations.map((d) => ({ platform: d.platform })) });

export const listedWithAccounts = async (s: ISetup) => listed(s, await accountsOf([s]));

/** Scenes edited while live: sessions showing this setup pick up the change at once. */
export async function refreshLiveSessions(setupId: string, userId: string, isDefault: boolean): Promise<void> {
  const io = getIOSafe();
  if (!io) return;
  const sessions = await Session.find({
    userId,
    $or: [{ 'live.setupId': setupId }, ...(isDefault ? [{ 'live.setupId': { $exists: false } }] : [])],
    status: { $in: ['active', 'waiting', 'scheduled'] },
  }).select('_id').limit(20);
  await Promise.all(sessions.map((x) => broadcastStage(io, String(x._id))));
}

/**
 * The setup when the caller may do what the request does in its workspace
 * (services/workspaceAccess.ts): viewers read, editors change and go live.
 */
/** One line of the activity log about a setup; changes fold into one line per working session. */
function logSetup(req: Request, action: 'setup.created' | 'setup.changed' | 'setup.deleted', s: ISetup, detail?: string): void {
  void recordActivity({ actorId: String(req.user?.userId), action, target: { kind: 'setup', id: s._id, name: s.name }, where: { doc: { userId: s.userId, workspaceId: s.workspaceId } }, ...(detail ? { detail } : {}) });
}

async function owned(req: Request): Promise<ISetup | null> {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return null;
  const setup = await Setup.findById(req.params.id);
  return setup && (await canOnDoc(String(req.user?.userId), setup, actionFor(req))) ? setup : null;
}

/** The setups of the workspace the app shows. */
export const listSetups = async (req: Request, res: Response): Promise<void> => {
  const { filter, role } = await workspaceScope(String(req.user?.userId));
  const setups = await Setup.find(filter).sort({ isDefault: -1, lastUsedAt: -1, createdAt: -1 });
  if (req.query.brief !== '1') await repairListed(setups);
  if (req.query.brief === '1') { res.json({ success: true, setups: setups.map(brief) }); return; }
  const accounts = await accountsOf(setups);
  res.json({ success: true, setups: setups.map((s) => listed(s, accounts, can(role, 'edit'))) });
};

export const createSetup = async (req: Request, res: Response): Promise<void> => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) { res.status(400).json({ success: false, message: 'Give the setup a name.' }); return; }
    const scope = await workspaceScope(String(req.user?.userId));
    if (!can(scope.role, 'edit')) { res.status(403).json({ success: false, message: VIEW_ONLY_MESSAGE }); return; }
    // A setup can start from scenes alone (a template); destinations can be added before going live.
    const destinations = req.body?.destinations === undefined ? [] : await buildDestinations(req.body.destinations, String(req.user?.userId), String(scope.ws._id));
    if (typeof destinations === 'string') { res.status(400).json({ success: false, message: destinations }); return; }
    const cleaned = req.body?.scenes === undefined ? undefined : sanitizeScenes(req.body.scenes);
    if (typeof cleaned === 'string') { res.status(400).json({ success: false, message: cleaned }); return; }
    // Imported show packs stay in their workspace (services/packs/setupLayers.ts).
    const scenes = cleaned && await keepOwnPackRefs(cleaned, scope.ws._id);
    const first = (await Setup.countDocuments(scope.filter)) === 0;
    const setup = await Setup.create({
      ...scope.fields, name, destinations, isDefault: first,
      quality: req.body?.quality === '720p' ? '720p' : '1080p',
      ...(scenes ? { scenes } : {}),
    });
    logSetup(req, 'setup.created', setup);
    res.status(201).json({ success: true, setup: await listedWithAccounts(setup) });
  } catch (error) {
    logger.error('Create setup failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save the setup' });
  }
};

/** A copy with the same scenes, quality and destinations (stream keys stay encrypted, never sent to the browser). */
export const duplicateSetup = async (req: Request, res: Response): Promise<void> => {
  try {
    const src = await owned(req);
    if (!src) { res.status(404).json({ success: false, message: 'Setup not found' }); return; }
    const copy = await Setup.create({
      userId: req.user?.userId, ...(src.workspaceId ? { workspaceId: src.workspaceId } : {}), name: `${src.name} copy`.slice(0, 60), isDefault: false, quality: src.quality,
      destinations: src.destinations.map((d) => ({ platform: d.platform, label: d.label, rtmpUrl: d.rtmpUrl, keyCipher: d.keyCipher, keyLast4: d.keyLast4, format: d.format, accountId: d.accountId, live: d.live })),
      scenes: src.scenes,
    });
    logSetup(req, 'setup.created', copy, `copy of ${src.name}`);
    res.status(201).json({ success: true, setup: await listedWithAccounts(copy) });
  } catch (error) {
    logger.error('Duplicate setup failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not duplicate the setup' });
  }
};

export const updateSetup = async (req: Request, res: Response): Promise<void> => {
  try {
    const setup = await owned(req);
    if (!setup) { res.status(404).json({ success: false, message: 'Setup not found' }); return; }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) setup.name = req.body.name.trim();
    if (req.body?.quality === '720p' || req.body?.quality === '1080p') setup.quality = req.body.quality;
    if (req.body?.brandId !== undefined) {
      const bid = req.body.brandId;
      if (bid === null) setup.set('brandId', undefined);
      else if (typeof bid === 'string' && mongoose.Types.ObjectId.isValid(bid) && await sameHome(setup, await Brand.findById(bid).select('userId workspaceId').lean())) setup.set('brandId', bid);
      else { res.status(400).json({ success: false, message: 'That brand is not yours.' }); return; }
    }
    if (req.body?.scenes !== undefined) {
      const cleaned = sanitizeScenes(req.body.scenes);
      if (typeof cleaned === 'string') { res.status(400).json({ success: false, message: cleaned }); return; }
      const scenes = await keepOwnPackRefs(cleaned, await setupWorkspaceId(setup));
      // Optimistic concurrency: the editor says which revision it edited; a newer one on the server wins unless it forces.
      const base = req.body.scenesRev;
      if (typeof base === 'number' && base !== (setup.scenesRev ?? 0) && req.body.force !== true) {
        res.status(409).json({ success: false, message: 'These scenes were changed in another tab or device.', setup: listed(setup) });
        return;
      }
      setup.scenesRev = (setup.scenesRev ?? 0) + 1;
      setup.set('scenes', scenes);
      setup.markModified('scenes');
    }
    if (req.body?.destinations !== undefined) {
      const destinations = await buildDestinations(req.body.destinations, String(req.user?.userId), await setupWorkspaceId(setup), setup.destinations);
      if (typeof destinations === 'string') { res.status(400).json({ success: false, message: destinations }); return; }
      setup.set('destinations', destinations);
    }
    await setup.save();
    if (req.body?.scenes !== undefined || req.body?.brandId !== undefined) {
      await refreshLiveSessions(String(setup._id), String(setup.userId), setup.isDefault);
      if (setup.overlayHash) await refreshOverlay(String(setup._id));
    }
    logSetup(req, 'setup.changed', setup);
    res.json({ success: true, setup: await listedWithAccounts(setup) });
  } catch (error) {
    logger.error('Update setup failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save the setup' });
  }
};

export const deleteSetup = async (req: Request, res: Response): Promise<void> => {
  const setup = await owned(req);
  if (!setup) { res.status(404).json({ success: false, message: 'Setup not found' }); return; }
  await setup.deleteOne();
  await deleteNotesOfSetup(setup).catch((e: Error) => logger.warn('Slide notes not removed with setup', { error: e.message }));
  logSetup(req, 'setup.deleted', setup);
  if (setup.isDefault) {
    const next = await Setup.findOne(await homeFilter(setup)).sort({ lastUsedAt: -1, createdAt: -1 });
    if (next) { next.isDefault = true; await next.save(); }
  }
  res.json({ success: true });
};

export const makeDefault = async (req: Request, res: Response): Promise<void> => {
  const setup = await owned(req);
  if (!setup) { res.status(404).json({ success: false, message: 'Setup not found' }); return; }
  await Setup.updateMany(await homeFilter(setup), { $set: { isDefault: false } });
  setup.isDefault = true;
  await setup.save();
  res.json({ success: true });
};

/**
 * A destination at go-live, by reference: `ref` names it for egress start
 * and update (services/liveTargets.ts), with the ingest host and a masked
 * key hint to show. A signed-in one carries what to prepare and the account.
 */
function useView(setup: ISetup, d: ISetupDestination, accounts: Map<string, AccountBrief>) {
  const ref = { setupId: String(setup._id), destinationId: String((d as ISetupDestination & { _id: mongoose.Types.ObjectId })._id) };
  const base = { ref, platform: d.platform, label: d.label ?? null, format: d.format ?? defaultFormat(d.platform) };
  if (!d.accountId) return { ...base, host: targetHost(d.rtmpUrl), keyHint: d.keyLast4 ? `••••${d.keyLast4}` : '' };
  // This server has no app keys for the platform: said up front, not only when Go live fails.
  const live = d.platform === 'youtube' || d.platform === 'twitch' ? d.platform : null;
  const notSetUp = live && !isSetUp(socialConfig(), live) ? notSetUpMessage(live, 'live') : null;
  return { ...base, host: '', keyHint: '', signedIn: { ...ref, account: accounts.get(String(d.accountId)) ?? null, notSetUp } };
}

/** At go-live: the setup's destinations by reference, for someone who may edit it. No address or key. */
export const useSetup = async (req: Request, res: Response): Promise<void> => {
  try {
    const setup = await owned(req);
    if (!setup) { res.status(404).json({ success: false, message: 'Setup not found' }); return; }
    setup.lastUsedAt = new Date();
    await setup.save();
    const accounts = await accountsOf([setup]);
    res.json({
      success: true,
      quality: setup.quality,
      destinations: setup.destinations.map((d) => useView(setup, d, accounts)),
    });
  } catch (error) {
    logger.error('Use setup failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not read this setup' });
  }
};
