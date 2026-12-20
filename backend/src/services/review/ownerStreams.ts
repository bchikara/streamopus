import mongoose from 'mongoose';
import { Comment, type CommentStream } from '../../models/Comment';
import { projectAccess } from '../workspaceAccess';
import { can } from '../../utils/workspaceRoles';
import { logger } from '../../utils/logger';
import { editTarget, exportTarget, takeTarget, type Target } from './targets';
import type { Actor } from './access';

/**
 * Who may read and write a take's or edit's comments inside Cue: everyone who
 * may open it, by the SAME check the edit room uses (services/workspaceAccess.ts
 * projectAccess, workspace roles; whoever else that shared helper lets into a
 * show is handled there too). The comment routes (controllers/commentController.ts)
 * and the live push watch (socket/handlers/commentWatchHandlers.ts) both ask
 * here, so a socket never hears what REST would refuse. The edit's maker is
 * the 'owner' actor; everyone else is 'team' (services/review/access.ts says
 * what each may do). Review-link guests never come through here.
 */

export type TeamAction = 'view' | 'comment';
export type Opened = { t: Target; actor: Actor } | { status: 403 | 404 };

async function openFor(t: Target | null, userId: string, action: TeamAction): Promise<Opened> {
  if (!t) return { status: 404 };
  try {
    const a = await projectAccess(userId, t.projectId, action);
    if (!a.ok) return { status: a.status === 403 ? 403 : 404 };
    const actor: Actor = userId === t.ownerId ? { kind: 'owner', userId } : { kind: 'team', userId, canEdit: can(a.role, 'edit') };
    return { t, actor };
  } catch (error) {
    logger.error('Comment access check failed', error as Error);
    return { status: 404 };
  }
}

/** The stream named by { take | edit } (query, body or socket payload), when `userId` may do `action` there. */
export async function teamStream(src: Record<string, unknown>, userId: string, action: TeamAction): Promise<Opened> {
  const t = typeof src.edit === 'string' ? await editTarget(src.edit) : typeof src.take === 'string' ? await takeTarget(src.take) : null;
  return openFor(t, userId, action);
}

/** The stream a comment belongs to, when `userId` may do `action` there. */
export async function streamOfComment(id: unknown, userId: string, action: TeamAction): Promise<Opened> {
  if (typeof id !== 'string' || !mongoose.Types.ObjectId.isValid(id)) return { status: 404 };
  const c = await Comment.findById(id).select('stream streamId recordingId').lean<{ stream: CommentStream; streamId?: unknown; recordingId: unknown }>();
  if (!c) return { status: 404 };
  const t = c.stream === 'take' ? await takeTarget(String(c.recordingId)) : c.stream === 'edit' ? await editTarget(String(c.streamId)) : await exportTarget(String(c.streamId));
  return openFor(t, userId, action);
}
