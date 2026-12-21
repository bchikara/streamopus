import { Request, Response } from 'express';
import User from '../models/User';
import { MAX_COMMENT_CHARS } from '../models/Comment';
import { getPresignedDownloadUrl, getPresignedInlineUrl } from '../services/r2Service';
import { downloadAllowed } from '../services/approvals/gates';
import { abilities, can, type Actor } from '../services/review/access';
import { allowed, createComment, deleteComment, editBody, findInStream, loadComments, parseNewComment, setResolved, viewComments } from '../services/review/comments';
import { notifyComment } from '../services/review/commentNotify';
import { peopleFor } from '../services/review/people';
import { recordOpen, shareByToken, targetOfShare, type ShareLean } from '../services/review/shares';
import { takeMediaKeys, type Target } from '../services/review/targets';
import { cleanReviewerName, reviewerIdOf } from '../utils/reviewToken';
import { logger } from '../utils/logger';
import { linkApproval } from '../services/approvals/viaLink';
import { recordActivity } from '../services/activity';
import { markReviewer } from '../services/review/reviewPresence';
import { pushCommentChange } from '../services/review/commentPush';
import { reviewPassOk, unlockLink } from '../services/review/linkPassword';
import { recordShareActivity } from '../services/review/shareActivity';
import { commentsOfVersion, pickVersion, versionAllowed, type VersionView } from '../services/review/versionStack';

/**
 * The public review page's API (/review/<token>): no account needed. The
 * token is the permission (services/review/shares.ts); access.ts decides what
 * the holder may do. A signed-in visitor acts as themselves (the owner keeps
 * every right; anyone else is a link member); a visitor without an account
 * types a name and is known by their browser key (X-Reviewer-Key). Every
 * route is rate limited per connection and link (middleware/rateLimit.ts).
 */

const MEDIA_LINK_SEC = 3600;
/** Downloads off: the player's link lives 4 minutes (the review player asks again when it runs out). */
export const MEDIA_LINK_NO_DOWNLOAD_SEC = 240;

/** The name a reviewer typed earlier, sent URI-encoded in X-Reviewer-Name (only labels the owner's activity line). */
const headerName = (v: string | undefined): string => { try { return v ? decodeURIComponent(v).slice(0, 80) : ''; } catch { return ''; } };

export interface Opened {
  share: ShareLean; target: Target & { files?: Array<{ key: string; contentType: string }> }; actor: Actor; userName: string | null;
  /** A stacked link (collab-link-version-stack): every version and the one shown (`?v=`, else the newest). */
  version: { versions: VersionView[]; current: VersionView } | null;
}

export async function openedReview(req: Request, res: Response): Promise<Opened | null> {
  const found = await shareByToken(req.params.token);
  if ('status' in found) { res.status(found.status).json({ success: false, message: found.message, state: found.status === 410 ? 'closed' : 'missing' }); return null; }
  const picked = await pickVersion(found.share, req.query.v);
  // Not stacked: `?v=` may only name the link's own export or one its owner attached; a newer one was never shared.
  if (!versionAllowed(found.share, req.query.v)) { res.status(404).json({ success: false, message: 'That version is not shared on this link', state: 'missing' }); return null; }
  const target = picked?.target ?? await targetOfShare(found.share);
  if (!target) { res.status(410).json({ success: false, message: 'What was shared here is no longer available', state: 'closed' }); return null; }
  const userId = req.user?.userId ? String(req.user.userId) : null;
  // A link with a password: everyone but the owner needs the pass from POST /unlock (services/review/linkPassword.ts).
  if (userId !== target.ownerId && !reviewPassOk(found.share, req.headers.cookie)) {
    res.status(401).json({ success: false, message: 'This review needs a password', state: 'password' });
    return null;
  }
  const link = { access: found.share.access, expiresAt: found.share.expiresAt, revokedAt: found.share.revokedAt };
  let actor: Actor;
  let userName: string | null = null;
  if (userId) {
    const user = await User.findById(userId).select('name').lean<{ name?: string }>();
    userName = user?.name ?? null;
    actor = userId === target.ownerId ? { kind: 'owner', userId } : { kind: 'member', userId, link };
  } else {
    actor = { kind: 'reviewer', reviewerId: reviewerIdOf(req.get('x-reviewer-key'), String(found.share._id)) ?? '', link };
  }
  return { share: found.share, target, actor, userName, version: picked ? { versions: picked.versions, current: picked.current } : null };
}

async function payload(o: Opened): Promise<Record<string, unknown>> {
  const people = await peopleFor(o.target);
  const placeIn = o.share.kind === 'export' && o.target.doc ? o.target : undefined;
  // Internal (team-only) comments are never loaded for anyone but the owner (collab-internal-comments).
  const rows = await loadComments(o.target, o.actor.kind !== 'owner');
  // On a stacked link each version keeps its own threads.
  const shown = o.version ? commentsOfVersion(rows, o.version.current.id, o.version.current.latest) : rows;
  const comments = viewComments(shown, o.target, o.actor, people, placeIn);
  return {
    success: true, comments, people: people.map(({ id, name }) => ({ id, name })), can: abilities(o.actor, Date.now()),
    me: o.actor.kind === 'reviewer' ? null : { name: o.userName, owner: o.actor.kind === 'owner' },
  };
}

/** GET /api/review/:token: what is shared, how it plays, its comments, and what the visitor may do. */
export const getReview = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openedReview(req, res);
    if (!o) return;
    await recordOpen(o.share, o.actor.kind === 'member' ? o.actor.userId : null);
    void recordShareActivity(o.share, o.actor, 'opened', o.userName ?? headerName(req.get('x-reviewer-name')));
    const t = o.target;
    const vq = o.version ? `?v=${o.version.current.id}` : '';
    const media = o.share.kind === 'export'
      ? { video: (t.files?.[0]?.contentType ?? '').startsWith('audio/') ? undefined : 'video', audio: (t.files?.[0]?.contentType ?? '').startsWith('audio/') ? 'audio' : undefined }
      : await takeMediaKeys(t.recordingId).then((k) => ({ video: k.video ? 'video' : undefined, audio: k.audio ? 'audio' : undefined }));
    res.json({
      ...(await payload(o)), kind: o.share.kind, title: t.title, duration: t.duration, access: o.share.access,
      expiresAt: o.share.expiresAt ? new Date(o.share.expiresAt).toISOString() : null,
      approval: await linkApproval(o.share, o.actor),
      canDownload: o.share.allowDownload === true || o.actor.kind === 'owner',
      media: { ...(media.video ? { video: `/api/review/${req.params.token}/media/video${vq}` } : {}), ...(media.audio ? { audio: `/api/review/${req.params.token}/media/audio${vq}` } : {}) },
      versions: o.version?.versions ?? [], version: o.version?.current.id ?? null,
    });
  } catch (error) {
    logger.error('Open review link failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not open this review' });
  }
};

/** GET /api/review/:token/comments: the comments again (live push and the slow poll). Not counted as an opening. */
export const getReviewComments = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openedReview(req, res);
    if (!o) return;
    res.json(await payload(o));
  } catch (error) {
    logger.error('Review comments read failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the comments' });
  }
};

/**
 * GET /api/review/:token/media/:part (video | audio): a link to play the stored
 * file (security review 2026-12-20):
 * - an export follows the workspace's Require approval rule like the download
 *   (403 `approval-required`), so an unapproved cut is not played at all;
 * - always `Content-Disposition: inline` with no file name; with downloads off
 *   it lives MEDIA_LINK_NO_DOWNLOAD_SEC (the player asks again on expiry), else
 *   an hour. A player still receives the bytes: downloads off removes the
 *   Download button and the attachment link, it cannot stop a recording.
 */
export const getReviewMedia = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openedReview(req, res);
    if (!o) return;
    const part = req.params.part;
    let key: string | undefined;
    if (o.share.kind === 'export') key = o.target.files?.[0]?.key;
    else { const keys = await takeMediaKeys(o.target.recordingId); key = part === 'audio' ? keys.audio : keys.video; }
    if (!key || (part !== 'video' && part !== 'audio')) { res.status(404).json({ success: false, message: 'Nothing to play' }); return; }
    if (o.share.kind === 'export' && o.target.exportId) {
      const verdict = await downloadAllowed(o.actor.kind === 'reviewer' ? '' : o.actor.userId, { _id: o.target.exportId, projectId: o.target.projectId });
      if (!verdict.ok) { res.status(403).json({ success: false, code: 'approval-required', message: 'This can be watched once it is approved' }); return; }
    }
    const short = o.share.allowDownload !== true && o.actor.kind !== 'owner';
    res.setHeader('Cache-Control', 'private, no-store');
    res.redirect(302, await getPresignedInlineUrl(key, short ? MEDIA_LINK_NO_DOWNLOAD_SEC : MEDIA_LINK_SEC));
  } catch (error) {
    logger.error('Review media failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the video' });
  }
};

const DOWNLOAD_LINK_SEC = 300;

/**
 * GET /api/review/:token/download[?json=1]: the file itself, as an attachment, only
 * when the owner allowed downloads on this link (403 `download-off`
 * otherwise: no signed link is ever made). An export also follows the
 * workspace's "Require approval" (403 `approval-required`). A 5-minute link.
 */
export const getReviewDownload = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openedReview(req, res);
    if (!o) return;
    if (o.share.allowDownload !== true && o.actor.kind !== 'owner') { res.status(403).json({ success: false, code: 'download-off', message: 'Downloads are off for this link' }); return; }
    let key: string | undefined;
    if (o.share.kind === 'export') {
      key = o.target.files?.[0]?.key;
      const verdict = o.target.exportId ? await downloadAllowed(o.actor.kind === 'reviewer' ? '' : o.actor.userId, { _id: o.target.exportId, projectId: o.target.projectId }) : { ok: true };
      if (!verdict.ok) { res.status(403).json({ success: false, code: 'approval-required', message: 'This can be downloaded once it is approved' }); return; }
    } else {
      const keys = await takeMediaKeys(o.target.recordingId);
      key = keys.video ?? keys.audio;
    }
    if (!key) { res.status(404).json({ success: false, message: 'Nothing to download' }); return; }
    const ext = (/\.([a-z0-9]{2,4})$/i.exec(key)?.[1] ?? 'mp4').toLowerCase();
    void recordShareActivity(o.share, o.actor, 'downloaded', o.userName ?? (headerName(req.get('x-reviewer-name')) || (typeof req.query.name === 'string' ? req.query.name : '')));
    res.setHeader('Cache-Control', 'private, no-store');
    const url = await getPresignedDownloadUrl(key, DOWNLOAD_LINK_SEC, `${o.target.title || 'Review'}.${ext}`);
    // The review page asks with fetch (?json=1) so its reviewer key travels in X-Reviewer-Key, never in a URL, and the download is credited to them.
    if (req.query.json === '1') { res.json({ success: true, url }); return; }
    res.redirect(302, url);
  } catch (error) {
    logger.error('Review download failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not download the file' });
  }
};

/** The name a comment is signed with: the account's, or the one the reviewer typed. */
export function reviewAuthor(o: Opened, body: unknown): { userId?: string; reviewerId?: string; shareId: string; name: string } | null {
  const shareId = String(o.share._id);
  if (o.actor.kind === 'reviewer') {
    const name = cleanReviewerName((body as { name?: unknown } | undefined)?.name);
    return name && o.actor.reviewerId ? { reviewerId: o.actor.reviewerId, shareId, name } : null;
  }
  return { userId: o.actor.userId, shareId, name: o.userName || 'Someone' };
}

/** POST /api/review/:token/comments { name (no account), body, at, end?, parentId? }: times are seconds of what is played. */
export const postReviewComment = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openedReview(req, res);
    if (!o) return;
    if (!can(o.actor, 'comment', Date.now())) { res.status(403).json({ success: false, message: 'This link is for watching only' }); return; }
    const author = reviewAuthor(o, req.body);
    if (!author) { res.status(400).json({ success: false, message: 'Add your name so the owner knows who wrote this' }); return; }
    const viaExport = o.share.kind === 'export' && o.target.stream === 'edit';
    const input = parseNewComment(req.body, o.target.duration);
    if ('error' in input) { res.status(400).json({ success: false, message: input.error }); return; }
    const made = await createComment(o.target, { ...input, internal: false }, author, await peopleFor(o.target), viaExport, o.actor.kind !== 'owner');
    if ('error' in made) { res.status(made.status).json({ success: false, message: made.error }); return; }
    void notifyComment(o.target, made);
    pushCommentChange(o.target, { kind: made.parentId ? 'reply' : 'new', id: String(made._id), internal: made.internal === true });
    void recordShareActivity(o.share, o.actor, 'commented', author.name);
    res.status(201).json({ ...(await payload(o)), id: String(made._id) });
  } catch (error) {
    logger.error('Review comment failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save the comment' });
  }
};

/** PATCH /api/review/:token/comments/:id { resolved?, body? }: resolve your own thread, or change your own words. */
export const patchReviewComment = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openedReview(req, res);
    if (!o) return;
    const c = await findInStream(o.target, req.params.id, o.actor.kind !== 'owner');
    if (!c) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const b = (req.body ?? {}) as { resolved?: unknown; body?: unknown };
    const mine = allowed(o.actor, 'delete', c);
    if (typeof b.resolved === 'boolean') {
      if (c.parentId || !allowed(o.actor, 'resolve', c)) { res.status(403).json({ success: false, message: 'Only the owner or whoever started the thread can resolve it' }); return; }
      await setResolved(c._id, b.resolved, o.actor.kind === 'reviewer' ? c.author.name : o.userName || 'Someone');
      void recordActivity({
        actorId: o.actor.kind === 'reviewer' ? null : o.actor.userId, ...(o.actor.kind === 'reviewer' ? { actorName: `${c.author.name} (review link)` } : {}),
        action: b.resolved ? 'comment.resolved' : 'comment.reopened', target: { kind: 'comment', id: c._id, name: o.target.title }, where: { projectId: o.target.projectId },
      });
    }
    if (typeof b.body === 'string') {
      const body = b.body.trim();
      if (!mine || !body || body.length > MAX_COMMENT_CHARS) { res.status(403).json({ success: false, message: 'Only your own comment can be changed, and it cannot be empty' }); return; }
      await editBody(c._id, body, await peopleFor(o.target));
    }
    if (typeof b.resolved === 'boolean' || typeof b.body === 'string') pushCommentChange(o.target, { kind: typeof b.body === 'string' ? 'edited' : b.resolved ? 'resolved' : 'reopened', id: String(c._id), internal: c.internal === true });
    res.json(await payload(o));
  } catch (error) {
    logger.error('Review comment change failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not change the comment' });
  }
};

/** DELETE /api/review/:token/comments/:id: your own comment (the owner: any). */
export const deleteReviewComment = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openedReview(req, res);
    if (!o) return;
    const c = await findInStream(o.target, req.params.id, o.actor.kind !== 'owner');
    if (!c) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    if (!allowed(o.actor, 'delete', c)) { res.status(403).json({ success: false, message: 'Only your own comment can be deleted' }); return; }
    await deleteComment(c);
    pushCommentChange(o.target, { kind: 'deleted', id: String(c._id), internal: c.internal === true });
    res.json(await payload(o));
  } catch (error) {
    logger.error('Review comment delete failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not delete the comment' });
  }
};

/**
 * POST /api/review/:token/here {name?, gone?}: the review page is open (a
 * heartbeat every 20 s) or closing (`gone`). The editor's presence list shows
 * who is watching (services/review/reviewPresence.ts). Answers 204.
 */
export const postReviewHere = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openedReview(req, res);
    if (!o) return;
    await markReviewer(o, req.body, req.ip ?? '');
    res.status(204).end();
  } catch (error) {
    logger.error('Review presence failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not update who is here' });
  }
};

/**
 * POST /api/review/:token/unlock {password}: a password-protected link. Right
 * = a 12 h pass cookie (204); wrong = 401 with one calm line; too many tries
 * on this link from everywhere = 429. Limited per connection and link too.
 */
export const postReviewUnlock = async (req: Request, res: Response): Promise<void> => {
  try {
    const found = await shareByToken(req.params.token);
    if ('status' in found) { res.status(found.status).json({ success: false, message: found.message, state: found.status === 410 ? 'closed' : 'missing' }); return; }
    const r = await unlockLink(found.share, (req.body as { password?: unknown } | undefined)?.password, req.ip ?? '', res);
    if (r === 'ok' || r === 'none') { res.status(204).end(); return; }
    if (r === 'locked') { res.status(429).json({ success: false, code: 'locked', message: 'Password entry on this link is paused for an hour. Ask whoever sent it.' }); return; }
    if (r === 'busy') { res.status(429).json({ success: false, code: 'slow-down', message: 'Too many wrong tries from here. Try again in an hour.' }); return; }
    res.status(401).json({ success: false, state: 'password', message: 'That password is not right.' });
  } catch (error) {
    logger.error('Review unlock failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not check the password' });
  }
};

/** POST /api/review/:token/viewed {name?}: the player started (once per page load); the owner's activity says "played". 204. */
export const postReviewViewed = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openedReview(req, res);
    if (!o) return;
    void recordShareActivity(o.share, o.actor, 'viewed', o.userName ?? (req.body as { name?: unknown } | undefined)?.name);
    res.status(204).end();
  } catch (error) {
    logger.error('Review viewed failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not note that' });
  }
};
