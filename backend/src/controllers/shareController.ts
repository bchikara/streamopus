import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Export } from '../models/Project';
import { editTarget, takeTarget } from '../services/review/targets';
import { createShare, listShares, ownedShare, ownedShareTarget, parseNewShare, revokeShare, updateShare, viewShare, type ShareLean } from '../services/review/shares';
import { logger } from '../utils/logger';
import { recordActivity } from '../services/activity';
import { closeLinkSockets } from '../services/review/commentPush';
import { activityOf } from '../services/review/shareActivity';
import { addVersion } from '../services/review/versionStack';
import { ShareLink } from '../models/ShareLink';
import { mayShareFromShow } from '../services/review/reviewPreview';

/**
 * Review links, owner only: make one for a take or a finished export
 * (view and comment, or view only; no expiry, 1, 7 or 30 days), list them,
 * change access or expiry, revoke. Someone else's take, edit or link: 404.
 */

const me = (req: Request) => String(req.user?.userId);
const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };

async function titles(rows: ShareLean[]): Promise<Map<string, string>> {
  const ids = rows.filter((r) => r.exportId).map((r) => r.exportId as mongoose.Types.ObjectId);
  const names = ids.length ? await Export.find({ _id: { $in: ids } }).select('name').lean<Array<{ _id: unknown; name?: string }>>() : [];
  return new Map(names.map((n) => [String(n._id), n.name ?? 'Export']));
}

const viewAll = async (rows: ShareLean[], fallback: string) => {
  const names = await titles(rows);
  return rows.map((r) => viewShare(r, r.exportId ? names.get(String(r.exportId)) ?? 'Export' : fallback));
};

/** GET /api/shares?take=<recordingId> | ?edit=<editId> (the links of the edit's exports). */
export const getShares = async (req: Request, res: Response): Promise<void> => {
  try {
    const q = req.query as Record<string, unknown>;
    const t = typeof q.edit === 'string' ? await editTarget(q.edit) : typeof q.take === 'string' ? await takeTarget(q.take) : null;
    if (!t || t.ownerId !== me(req)) { notFound(res); return; }
    const rows = await listShares(me(req), t.stream === 'edit' && t.editId ? { editId: t.editId } : { recordingId: t.recordingId });
    res.json({ success: true, shares: await viewAll(rows, t.title) });
  } catch (error) {
    logger.error('List review links failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the links' });
  }
};

/** POST /api/shares { kind: 'take' | 'export', id, access?: 'comment' | 'view', expiresInDays?: 1 | 7 | 30 | null }. */
export const postShare = async (req: Request, res: Response): Promise<void> => {
  try {
    const b = (req.body ?? {}) as { kind?: unknown; id?: unknown };
    const t = await ownedShareTarget(b.kind, b.id, me(req));
    if (!t) { res.status(404).json({ success: false, message: b.kind === 'export' ? 'Only a finished video or audio export can be shared' : 'Not found' }); return; }
    const input = parseNewShare(req.body);
    if ('error' in input) { res.status(400).json({ success: false, message: input.error }); return; }
    const made = await createShare(t, b.kind as 'take' | 'export', input);
    if ('error' in made) { res.status(made.status).json({ success: false, message: made.error }); return; }
    logger.info('Review link made', { kind: b.kind, by: me(req), access: input.access });
    void recordActivity({ actorId: me(req), action: 'review_link.created', target: { kind: 'review_link', id: made.share._id, name: t.title }, where: { projectId: t.projectId }, detail: input.access === 'comment' ? 'view and comment' : 'view only' });
    res.status(201).json({ success: true, share: viewShare(made.share, t.title) });
  } catch (error) {
    logger.error('Make review link failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not make the link' });
  }
};

/** PATCH /api/shares/:id { access?, expiresInDays? }. */
export const patchShare = async (req: Request, res: Response): Promise<void> => {
  try {
    const s = await ownedShare(req.params.id, me(req));
    if (!s) { notFound(res); return; }
    const problem = await updateShare(s, req.body);
    if (problem) { res.status(400).json({ success: false, message: problem.error }); return; }
    const fresh = await ownedShare(req.params.id, me(req));
    res.json({ success: true, share: fresh ? (await viewAll([fresh], 'Recording'))[0] : null });
  } catch (error) {
    logger.error('Change review link failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not change the link' });
  }
};

/** DELETE /api/shares/:id: revokes at once (the page shows "turned off"); comments made through it stay. */
export const deleteShare = async (req: Request, res: Response): Promise<void> => {
  try {
    const s = await ownedShare(req.params.id, me(req));
    if (!s) { notFound(res); return; }
    await revokeShare(s);
    closeLinkSockets(String(s._id), 'revoked');
    logger.info('Review link revoked', { id: String(s._id), by: me(req) });
    void recordActivity({ actorId: me(req), action: 'review_link.revoked', target: { kind: 'review_link', id: s._id, name: s.kind === 'take' ? 'take link' : 'export link' }, where: { projectId: s.projectId } });
    res.json({ success: true });
  } catch (error) {
    logger.error('Revoke review link failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not turn the link off' });
  }
};

/** GET /api/shares/:id/activity: who opened, played, commented, downloaded or decided on this link, newest first (owner only). */
export const getShareActivity = async (req: Request, res: Response): Promise<void> => {
  try {
    const s = await ownedShare(req.params.id, me(req));
    if (!s) { notFound(res); return; }
    res.json({ success: true, activity: await activityOf(s._id) });
  } catch (error) {
    logger.error('Review link activity failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the activity' });
  }
};

/**
 * The link for "Add to this link": its owner, or anyone else who may make
 * review links from its show (a workspace member with edit rights,
 * `mayShareFromShow`; show guests never). Anyone else, and reviewers: 404.
 */
async function sharedByMe(id: unknown, userId: string): Promise<ShareLean | null> {
  if (typeof id !== 'string' || !mongoose.Types.ObjectId.isValid(id)) return null;
  const s = await ShareLink.findById(id).lean<ShareLean>();
  if (!s) return null;
  return String(s.ownerId) === userId || (await mayShareFromShow(userId, s.projectId)) ? s : null;
}

/** POST /api/shares/:id/versions {exportId}: "Add to this link", a later export of the edit joins an unstacked link. */
export const postShareVersion = async (req: Request, res: Response): Promise<void> => {
  try {
    const s = await sharedByMe(req.params.id, me(req));
    if (!s) { notFound(res); return; }
    if (s.revokedAt) { res.status(400).json({ success: false, message: 'This link was turned off. Make a new one.' }); return; }
    const exportId = (req.body as { exportId?: unknown } | undefined)?.exportId;
    const problem = await addVersion(s, exportId);
    if (problem) { res.status(problem.status).json({ success: false, message: problem.error }); return; }
    logger.info('Review link version added', { id: String(s._id), by: me(req) });
    const fresh = await ShareLink.findById(s._id).lean<ShareLean>();
    res.json({ success: true, share: fresh ? (await viewAll([fresh], 'Recording'))[0] : null });
  } catch (error) {
    logger.error('Add review link version failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not add the version' });
  }
};
