import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { DocVersion, type IDocVersion } from '../models/DocVersion';
import User from '../models/User';
import { keepDocVersion, planOfDoc, snapshotHash, type DocRef } from '../services/docVersions';
import { logger } from '../utils/logger';
import { ADAPTERS, isVersionKind, VersionDenied, type Loaded, type VersionAdapter } from './docVersionAdapters';

/**
 * REST for version history of setups, posts and webinar pages
 * (collab-versions): /api/versions/:kind/:id. Anyone who can see the
 * document reads its history; people who may change it name, rename, delete
 * and restore. Restore writes the old state back through the document's own
 * save rules, then keeps the result as a NEW version ("Restored from Version
 * 1"): the versions after it stay, so a restore can itself be undone.
 */

const MAX_NAME = 120;
const LIST_LIMIT = 300;
const cleanName = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, MAX_NAME) : '');
const oid = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);
const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };
const denied = (res: Response) => { res.status(403).json({ success: false, message: 'You can see this history, not change it. Ask an admin for Editor access.' }); };

type Found = { adapter: VersionAdapter; loaded: Loaded };

/** The document's adapter and current state when the caller may see it (or change it); answers the refusal itself otherwise. */
async function open(req: Request, res: Response, change: boolean): Promise<Found | null> {
  const kind = req.params.kind;
  if (!isVersionKind(kind)) { notFound(res); return null; }
  const adapter = ADAPTERS[kind];
  try {
    const loaded = await adapter.load(req, String(req.params.id ?? ''), change);
    if (!loaded) { notFound(res); return null; }
    return { adapter, loaded };
  } catch (error) {
    if (error instanceof VersionDenied) { denied(res); return null; }
    throw error;
  }
}

const versionOf = (ref: DocRef, vid: unknown) => (oid(vid) ? DocVersion.findOne({ _id: vid, kind: ref.kind, docId: ref.docId }) : Promise.resolve(null));

function view(v: IDocVersion, names: Map<string, string>, currentHash: string) {
  return {
    id: String(v._id), seq: v.seq, name: v.name, auto: v.auto, note: v.note ?? null, restoredFrom: v.restoredFrom ?? null,
    summary: v.summary ?? [], createdAt: v.createdAt.toISOString(), author: names.get(String(v.authorId)) ?? 'Someone', current: v.hash === currentHash,
  };
}

function fail(res: Response, what: string, error: unknown): void {
  logger.error(`${what} failed`, error as Error);
  res.status(500).json({ success: false, message: 'Something went wrong with the versions. Try again.' });
}

/** GET /api/versions/:kind/:id: newest first, without snapshots. */
export const listDocVersions = async (req: Request, res: Response): Promise<void> => {
  try {
    const f = await open(req, res, false);
    if (!f) return;
    const { ref, snapshot } = f.loaded;
    const rows = await DocVersion.find({ kind: ref.kind, docId: ref.docId }).select('-snapshot').sort({ seq: -1 }).limit(LIST_LIMIT).lean<IDocVersion[]>();
    const people = await User.find({ _id: { $in: [...new Set(rows.map((r) => String(r.authorId)))] } }).select('name').lean<Array<{ _id: unknown; name?: string }>>();
    const names = new Map(people.map((p) => [String(p._id), p.name || 'Someone']));
    const plan = await planOfDoc(ref);
    let canEdit = true;
    try { canEdit = Boolean(await f.adapter.load(req, String(req.params.id), true)); } catch { canEdit = false; }
    const hash = snapshotHash(snapshot);
    res.json({ success: true, versions: rows.map((v) => view(v, names, hash)), canEdit, limits: { versionDays: plan.versionDays, namedVersions: plan.namedVersions } });
  } catch (error) { fail(res, 'listDocVersions', error); }
};

async function namedRoom(ref: DocRef, res: Response): Promise<boolean> {
  const plan = await planOfDoc(ref);
  if ((await DocVersion.countDocuments({ kind: ref.kind, docId: ref.docId, auto: false })) < plan.namedVersions) return true;
  res.status(409).json({ success: false, code: 'named-limit', message: `Your plan keeps up to ${plan.namedVersions} named versions of each. Delete or unname one first.` });
  return false;
}

/** POST /api/versions/:kind/:id {name}: names the current state ("Name current version"). */
export const nameCurrentVersion = async (req: Request, res: Response): Promise<void> => {
  try {
    const name = cleanName((req.body as { name?: unknown } | undefined)?.name);
    if (!name) { res.status(400).json({ success: false, message: 'Give the version a name.' }); return; }
    const f = await open(req, res, true);
    if (!f || !(await namedRoom(f.loaded.ref, res))) return;
    const kept = await keepDocVersion(f.loaded.ref, f.loaded.snapshot, String(req.user?.userId), { auto: false, name });
    res.status(201).json({ success: true, id: kept.id, seq: kept.seq });
  } catch (error) { fail(res, 'nameCurrentVersion', error); }
};

/** PATCH /api/versions/:kind/:id/:vid {name}: naming an automatic version keeps it for good; an empty name makes it automatic again. */
export const renameDocVersion = async (req: Request, res: Response): Promise<void> => {
  try {
    const name = cleanName((req.body as { name?: unknown } | undefined)?.name);
    const f = await open(req, res, true);
    if (!f) return;
    const v = await versionOf(f.loaded.ref, req.params.vid);
    if (!v) { notFound(res); return; }
    if (name && v.auto && !(await namedRoom(f.loaded.ref, res))) return;
    v.name = name;
    v.auto = !name;
    await v.save();
    res.json({ success: true });
  } catch (error) { fail(res, 'renameDocVersion', error); }
};

/** DELETE /api/versions/:kind/:id/:vid */
export const deleteDocVersion = async (req: Request, res: Response): Promise<void> => {
  try {
    const f = await open(req, res, true);
    if (!f) return;
    const v = await versionOf(f.loaded.ref, req.params.vid);
    if (!v) { notFound(res); return; }
    await v.deleteOne();
    res.json({ success: true });
  } catch (error) { fail(res, 'deleteDocVersion', error); }
};

/** POST /api/versions/:kind/:id/:vid/restore: the chosen version becomes the current state, kept as a new version. */
export const restoreDocVersion = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = String(req.user?.userId);
    const f = await open(req, res, true);
    if (!f) return;
    const { ref, snapshot: now } = f.loaded;
    const v = await versionOf(ref, req.params.vid);
    if (!v) { notFound(res); return; }
    // The state being replaced is in the history before anything is written (documents from before history existed).
    await keepDocVersion(ref, now, userId, { auto: true });
    const applied = await f.adapter.apply(req, String(req.params.id), v.snapshot);
    if (!applied.ok) { res.status(applied.status).json({ success: false, message: applied.message }); return; }
    const after = await f.adapter.load(req, String(req.params.id), true);
    if (!after) { notFound(res); return; }
    const label = `Restored from ${v.name ? `“${v.name}”` : `Version ${v.seq}`}`.slice(0, MAX_NAME);
    const kept = await keepDocVersion(ref, after.snapshot, userId, { auto: true, name: label, note: 'restored', restoredFrom: v.seq });
    res.json({ success: true, id: kept.id, seq: kept.seq });
  } catch (error) { fail(res, 'restoreDocVersion', error); }
};
