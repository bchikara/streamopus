import { Request, Response } from 'express';
import User from '../models/User';
import { MAX_COMMENT_CHARS } from '../models/Comment';
import type { Target } from '../services/review/targets';
import { streamOfComment, teamStream, type Opened } from '../services/review/ownerStreams';
import { pushCommentChange } from '../services/review/commentPush';
import { peopleFor } from '../services/review/people';
import { abilities, type Actor } from '../services/review/access';
import { allowed, createComment, deleteComment, editBody, findInStream, loadComments, parseNewComment, setResolved, viewComments } from '../services/review/comments';
import { notifyComment } from '../services/review/commentNotify';
import { logger } from '../utils/logger';
import { recordActivity } from '../services/activity';

/**
 * Comments on a take or edit inside Cue (the Library's Review tab and the
 * editor's Comments panel), for everyone who may open it: the maker and the
 * team by the shared access check (services/review/ownerStreams.ts; viewers
 * read and comment, editors and up resolve and delete any comment;
 * services/review/access.ts). No access: 404; read-only where a write needs
 * more: 403. People outside reach comments only through a review link
 * (controllers/reviewController.ts), which never shows internal ones.
 */

const me = (req: Request) => String(req.user?.userId);
const EDIT_AXIS_MAX = 1e9;
const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };

const refused = (res: Response, o: { status: 403 | 404 }) => {
  if (o.status === 403) res.status(403).json({ success: false, message: 'You can view this but not change it' }); else notFound(res);
};

async function reply(res: Response, t: Target, actor: Actor, status = 200, extra: Record<string, unknown> = {}): Promise<void> {
  const people = await peopleFor(t);
  res.status(status).json({ success: true, stream: t.stream, comments: viewComments(await loadComments(t), t, actor, people), people, can: abilities(actor, Date.now()), ...extra });
}

/** GET /api/comments?take=<recordingId> | ?edit=<editId>: every comment and reply, oldest first, with who can be mentioned. */
export const listComments = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await teamStream(req.query as Record<string, unknown>, me(req), 'view');
    if ('status' in o) { refused(res, o); return; }
    await reply(res, o.t, o.actor);
  } catch (error) {
    logger.error('List comments failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the comments' });
  }
};

/** POST /api/comments { take | edit, body, at, end?, parentId?, internal? }: `internal` = team only, never on a review link; `at`/`end` are take seconds, or SOURCE seconds for an edit. */
export const postComment = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await teamStream((req.body ?? {}) as Record<string, unknown>, me(req), 'comment');
    if ('status' in o) { refused(res, o); return; }
    const t = o.t;
    // Edit comments are SOURCE seconds: added sources sit on far slots (SOURCE_STRIDE), so no take-length cap there.
    const input = parseNewComment(req.body, t.stream === 'edit' ? EDIT_AXIS_MAX : t.duration);
    if ('error' in input) { res.status(400).json({ success: false, message: input.error }); return; }
    const user = await User.findById(me(req)).select('name').lean<{ name?: string }>();
    const made = await createComment(t, input, { userId: me(req), name: user?.name || 'Owner' }, await peopleFor(t));
    if ('error' in made) { res.status(made.status).json({ success: false, message: made.error }); return; }
    void notifyComment(t, made);
    pushCommentChange(t, { kind: made.parentId ? 'reply' : 'new', id: String(made._id), internal: made.internal === true });
    await reply(res, t, o.actor, 201, { id: String(made._id) });
  } catch (error) {
    logger.error('Post comment failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save the comment' });
  }
};

/** PATCH /api/comments/:id { resolved?: boolean, body?: string }. */
export const patchComment = async (req: Request, res: Response): Promise<void> => {
  try {
    const o: Opened = await streamOfComment(req.params.id, me(req), 'comment');
    if ('status' in o) { refused(res, o); return; }
    const { t, actor } = o;
    const c = await findInStream(t, req.params.id);
    if (!c) { notFound(res); return; }
    const b = (req.body ?? {}) as { resolved?: unknown; body?: unknown };
    if (typeof b.resolved === 'boolean') {
      if (c.parentId) { res.status(403).json({ success: false, message: 'Only a thread can be resolved' }); return; }
      if (!allowed(actor, 'resolve', c)) { res.status(403).json({ success: false, message: 'Editors resolve threads; you can reply' }); return; }
      const user = await User.findById(me(req)).select('name').lean<{ name?: string }>();
      await setResolved(c._id, b.resolved, user?.name || 'Owner');
      void recordActivity({ actorId: me(req), action: b.resolved ? 'comment.resolved' : 'comment.reopened', target: { kind: 'comment', id: c._id, name: t.title }, where: { projectId: t.projectId } });
    }
    if (typeof b.body === 'string') {
      const body = b.body.trim();
      if (!body || body.length > MAX_COMMENT_CHARS || String(c.author.userId ?? '') !== me(req)) { res.status(400).json({ success: false, message: 'Only your own comment can be changed, and it cannot be empty' }); return; }
      await editBody(c._id, body, await peopleFor(t));
    }
    if (typeof b.resolved === 'boolean' || typeof b.body === 'string') pushCommentChange(t, { kind: typeof b.body === 'string' ? 'edited' : b.resolved ? 'resolved' : 'reopened', id: String(c._id), internal: c.internal === true });
    await reply(res, t, actor);
  } catch (error) {
    logger.error('Patch comment failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not change the comment' });
  }
};

/** DELETE /api/comments/:id: your own comment, or (maker, editors and up) any; a first comment takes its replies. */
export const removeComment = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await streamOfComment(req.params.id, me(req), 'comment');
    if ('status' in o) { refused(res, o); return; }
    const { t, actor } = o;
    const c = await findInStream(t, req.params.id);
    if (!c) { notFound(res); return; }
    if (!allowed(actor, 'delete', c)) { res.status(403).json({ success: false, message: 'Only your own comment can be deleted' }); return; }
    await deleteComment(c);
    pushCommentChange(t, { kind: 'deleted', id: String(c._id), internal: c.internal === true });
    await reply(res, t, actor);
  } catch (error) {
    logger.error('Delete comment failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not delete the comment' });
  }
};
