import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Setup, { PLATFORMS, defaultFormat, type ISetup, type ISetupDestination, type Platform } from '../models/Setup';
import { open, seal } from '../utils/secretBox';
import { logger } from '../utils/logger';
import { deleteNotesOfSetup } from '../services/slideNotes';
import { recordActivity } from '../services/activity';
import Session from '../models/Session';
import Brand from '../models/Brand';
import { getIOSafe } from '../services/socketService';
import { broadcastStage } from '../services/stageState';
import { defaultScenes, sanitizeScenes } from '../utils/sceneSchema';
import { refreshOverlay } from '../services/overlayLink';
import { actionFor, canOnDoc, homeFilter, sameHome, VIEW_ONLY_MESSAGE, workspaceScope } from '../services/workspaceAccess';
import { can } from '../utils/workspaceRoles';

/**
 * Setups: saved go-live kits (destinations + quality). Keys are encrypted at
 * rest and only ever listed as their last four characters; the full key is
 * returned only by `use`, to its owner, at the moment of going live.
 */

/** Platforms whose ingest address is fixed. The others give one per stream or region, so the user pastes it. */
const KNOWN_INGEST: Partial<Record<Platform, string>> = {
  youtube: 'rtmp://a.rtmp.youtube.com/live2',
  twitch: 'rtmp://live.twitch.tv/app',
  facebook: 'rtmps://live-api-s.facebook.com:443/rtmp/',
};

interface DestinationInput { id?: string; platform?: string; label?: string; rtmpUrl?: string; streamKey?: string; format?: string }

function listed(s: ISetup) {
  return {
    id: String(s._id), name: s.name, isDefault: s.isDefault, quality: s.quality,
    lastUsedAt: s.lastUsedAt ?? null,
    scenes: Array.isArray(s.scenes) && s.scenes.length ? s.scenes : defaultScenes(),
    scenesRev: s.scenesRev ?? 0,
    brandId: s.brandId ? String(s.brandId) : null,
    destinations: s.destinations.map((d) => ({
      id: String((d as ISetupDestination & { _id: mongoose.Types.ObjectId })._id),
      platform: d.platform, label: d.label ?? null, rtmpUrl: d.rtmpUrl, keyLast4: d.keyLast4, format: d.format ?? defaultFormat(d.platform),
    })),
  };
}

/** Validate and build destinations; an existing destination keeps its key unless a new one is given. */
function buildDestinations(input: unknown, existing: ISetupDestination[] = []): ISetupDestination[] | string {
  if (!Array.isArray(input)) return 'Add at least one destination.';
  const out: ISetupDestination[] = [];
  for (const raw of input as DestinationInput[]) {
    const platform = raw.platform as Platform;
    if (!PLATFORMS.includes(platform)) return 'Pick a platform for each destination.';
    const rtmpUrl = (raw.rtmpUrl?.trim() || KNOWN_INGEST[platform] || '');
    if (!/^rtmps?:\/\/\S+$/i.test(rtmpUrl)) return `Paste the stream URL for ${platform} (it starts with rtmp:// or rtmps://).`;
    const prior = raw.id ? existing.find((d) => String((d as ISetupDestination & { _id: mongoose.Types.ObjectId })._id) === raw.id) : undefined;
    const key = raw.streamKey?.trim();
    if (!key && !prior) return `Add the stream key for ${platform}.`;
    out.push({
      platform, label: raw.label?.trim() || undefined, rtmpUrl,
      keyCipher: key ? seal(key) : prior!.keyCipher,
      keyLast4: key ? key.slice(-4) : prior!.keyLast4,
      format: raw.format === 'portrait' || raw.format === 'landscape' || raw.format === 'square' ? raw.format : defaultFormat(platform),
    });
  }
  return out;
}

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
  const { filter } = await workspaceScope(String(req.user?.userId));
  const setups = await Setup.find(filter).sort({ isDefault: -1, lastUsedAt: -1, createdAt: -1 });
  res.json({ success: true, setups: setups.map(listed) });
};

export const createSetup = async (req: Request, res: Response): Promise<void> => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) { res.status(400).json({ success: false, message: 'Give the setup a name.' }); return; }
    // A setup can start from scenes alone (a template); destinations can be added before going live.
    const destinations = req.body?.destinations === undefined ? [] : buildDestinations(req.body.destinations);
    if (typeof destinations === 'string') { res.status(400).json({ success: false, message: destinations }); return; }
    const scenes = req.body?.scenes === undefined ? undefined : sanitizeScenes(req.body.scenes);
    if (typeof scenes === 'string') { res.status(400).json({ success: false, message: scenes }); return; }
    const scope = await workspaceScope(String(req.user?.userId));
    if (!can(scope.role, 'edit')) { res.status(403).json({ success: false, message: VIEW_ONLY_MESSAGE }); return; }
    const first = (await Setup.countDocuments(scope.filter)) === 0;
    const setup = await Setup.create({
      ...scope.fields, name, destinations, isDefault: first,
      quality: req.body?.quality === '720p' ? '720p' : '1080p',
      ...(scenes ? { scenes } : {}),
    });
    logSetup(req, 'setup.created', setup);
    res.status(201).json({ success: true, setup: listed(setup) });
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
      destinations: src.destinations.map((d) => ({ platform: d.platform, label: d.label, rtmpUrl: d.rtmpUrl, keyCipher: d.keyCipher, keyLast4: d.keyLast4, format: d.format })),
      scenes: src.scenes,
    });
    logSetup(req, 'setup.created', copy, `copy of ${src.name}`);
    res.status(201).json({ success: true, setup: listed(copy) });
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
      const scenes = sanitizeScenes(req.body.scenes);
      if (typeof scenes === 'string') { res.status(400).json({ success: false, message: scenes }); return; }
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
      const destinations = buildDestinations(req.body.destinations, setup.destinations);
      if (typeof destinations === 'string') { res.status(400).json({ success: false, message: destinations }); return; }
      setup.set('destinations', destinations);
    }
    await setup.save();
    if (req.body?.scenes !== undefined || req.body?.brandId !== undefined) {
      await refreshLiveSessions(String(setup._id), String(setup.userId), setup.isDefault);
      if (setup.overlayHash) await refreshOverlay(String(setup._id));
    }
    logSetup(req, 'setup.changed', setup);
    res.json({ success: true, setup: listed(setup) });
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

/** At go-live: the setup's destinations with their real keys, for its owner only. */
export const useSetup = async (req: Request, res: Response): Promise<void> => {
  try {
    const setup = await owned(req);
    if (!setup) { res.status(404).json({ success: false, message: 'Setup not found' }); return; }
    setup.lastUsedAt = new Date();
    await setup.save();
    res.json({
      success: true,
      quality: setup.quality,
      destinations: setup.destinations.map((d) => ({ platform: d.platform, label: d.label ?? null, url: d.rtmpUrl, streamKey: open(d.keyCipher), format: d.format ?? defaultFormat(d.platform) })),
    });
  } catch (error) {
    logger.error('Use setup failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not read this setup' });
  }
};
