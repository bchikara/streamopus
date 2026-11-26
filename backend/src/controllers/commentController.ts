import { Request, Response } from 'express';
import mongoose from 'mongoose';
import User from '../models/User';
import { Comment, type CommentStream } from '../models/Comment';
import { MAX_COMMENT_CHARS } from '../models/Comment';
import { editTarget, exportTarget, takeTarget, type Target } from '../services/review/targets';
import { peopleFor } from '../services/review/people';
import { abilities, type Actor } from '../services/review/access';
import { allowed, createComment, deleteComment, editBody, findInStream, loadComments, parseNewComment, setResolved, viewComments } from '../services/review/comments';
import { notifyComment } from '../services/review/commentNotify';
import { logger } from '../utils/logger';
import { recordActivity } from '../services/activity';

/**
 * The owner's comments on their own take or edit (the Library's Review tab
 * and the editor's Comments panel). Anyone else reaches comments only through
 * a review link (controllers/reviewController.ts). Not the owner: 404.
 */

const me = (req: Request) => String(req.user?.userId);
const EDIT_AXIS_MAX = 1e9;
const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };

/** The stream named by ?take= or ?edit= (query) or { take | edit } (body), when the caller owns it. */
async function ownedStream(src: Record<string, unknown>, userId: string): Promise<Target | null> {
  const t = typeof src.edit === 'string' ? await editTarget(src.edit) : typeof src.take === 'string' ? await takeTarget(src.take) : null;
  return t && t.ownerId === userId ? t : null;
}

async function streamOfComment(id: unknown, userId: string): Promise<Target | null> {
  if (typeof id !== 'string' || !mongoose.Types.ObjectId.isValid(id)) return null;
  const c = await Comment.findOne({ _id: id, ownerId: userId }).select('stream streamId recordingId').lean<{ stream: CommentStream; streamId?: unknown; recordingId: unknown }>();
  if (!c) return null;
  const t = c.stream === 'take' ? await takeTarget(String(c.recordingId)) : c.stream === 'edit' ? await editTarget(String(c.streamId)) : await exportTarget(String(c.streamId));
  return t && t.ownerId === userId ? t : null;
}

const ownerActor = (userId: string): Actor => ({ kind: 'owner', userId });

async function reply(res: Response, t: Target, userId: string, status = 200, extra: Record<string, unknown> = {}): Promise<void> {
  const people = await peopleFor(t);
  const actor = ownerActor(userId);
  res.status(status).json({ success: true, stream: t.stream, comments: viewComments(await loadComments(t), t, actor, people), people, can: abilities(actor, Date.now()), ...extra });
}

/** GET /api/comments?take=<recordingId> | ?edit=<editId>: every comment and reply, oldest first, with who can be mentioned. */
export const listComments = async (req: Request, res: Response): Promise<void> => {
  try {
    const t = await ownedStream(req.query as Record<string, unknown>, me(req));
    if (!t) { notFound(res); return; }
    await reply(res, t, me(req));
  } catch (error) {
    logger.error('List comments failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the comments' });
  }
};

/** POST /api/comments { take | edit, body, at, end?, parentId? }: `at`/`end` are take seconds, or SOURCE seconds for an edit. */
export const postComment = async (req: Request, res: Response): Promise<void> => {
  try {
    const t = await ownedStream((req.body ?? {}) as Record<string, unknown>, me(req));
    if (!t) { notFound(res); return; }
    // Edit comments are SOURCE seconds: added sources sit on far slots (SOURCE_STRIDE), so no take-length cap there.
    const input = parseNewComment(req.body, t.stream === 'edit' ? EDIT_AXIS_MAX : t.duration);
    if ('error' in input) { res.status(400).json({ success: false, message: input.error }); return; }
    const user = await User.findById(me(req)).select('name').lean<{ name?: string }>();
    const made = await createComment(t, input, { userId: me(req), name: user?.name || 'Owner' }, await peopleFor(t));
    if ('error' in made) { res.status(made.status).json({ success: false, message: made.error }); return; }
    void notifyComment(t, made);
    await reply(res, t, me(req), 201, { id: String(made._id) });
  } catch (error) {
    logger.error('Post comment failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save the comment' });
  }
};

/** PATCH /api/comments/:id { resolved?: boolean, body?: string }. */
export const patchComment = async (req: Request, res: Response): Promise<void> => {
  try {
    const t = await streamOfComment(req.params.id, me(req));
    const c = t ? await findInStream(t, req.params.id) : null;
    if (!t || !c) { notFound(res); return; }
    const b = (req.body ?? {}) as { resolved?: unknown; body?: unknown };
    const actor = ownerActor(me(req));
    if (typeof b.resolved === 'boolean') {
      if (c.parentId || !allowed(actor, 'resolve', c)) { res.status(403).json({ success: false, message: 'Only a thread can be resolved' }); return; }
      const user = await User.findById(me(req)).select('name').lean<{ name?: string }>();
      await setResolved(c._id, b.resolved, user?.name || 'Owner');
      void recordActivity({ actorId: me(req), action: b.resolved ? 'comment.resolved' : 'comment.reopened', target: { kind: 'comment', id: c._id, name: t.title }, where: { projectId: t.projectId } });
    }
    if (typeof b.body === 'string') {
      const body = b.body.trim();
      if (!body || body.length > MAX_COMMENT_CHARS || String(c.author.userId ?? '') !== me(req)) { res.status(400).json({ success: false, message: 'Only your own comment can be changed, and it cannot be empty' }); return; }
      await editBody(c._id, body, await peopleFor(t));
    }
    await reply(res, t, me(req));
  } catch (error) {
    logger.error('Patch comment failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not change the comment' });
  }
};

/** DELETE /api/comments/:id: the owner may delete any comment on their work (a first comment takes its replies). */
export const removeComment = async (req: Request, res: Response): Promise<void> => {
  try {
    const t = await streamOfComment(req.params.id, me(req));
    const c = t ? await findInStream(t, req.params.id) : null;
    if (!t || !c) { notFound(res); return; }
    await deleteComment(c);
    await reply(res, t, me(req));
  } catch (error) {
    logger.error('Delete comment failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not delete the comment' });
  }
};
