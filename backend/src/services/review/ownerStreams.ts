import mongoose from 'mongoose';
import { Comment, type CommentStream } from '../../models/Comment';
import { editTarget, exportTarget, takeTarget, type Target } from './targets';

/**
 * The owner's own comment streams. The comment routes (controllers/commentController.ts)
 * and the live push watch (socket/handlers/commentWatchHandlers.ts) ask the
 * same two questions here, so a socket can never watch what REST would refuse.
 */

/** The stream named by { take | edit } (query, body or socket payload), when `userId` owns it. */
export async function ownedStream(src: Record<string, unknown>, userId: string): Promise<Target | null> {
  const t = typeof src.edit === 'string' ? await editTarget(src.edit) : typeof src.take === 'string' ? await takeTarget(src.take) : null;
  return t && t.ownerId === userId ? t : null;
}

/** The stream a comment of the owner's belongs to. */
export async function streamOfComment(id: unknown, userId: string): Promise<Target | null> {
  if (typeof id !== 'string' || !mongoose.Types.ObjectId.isValid(id)) return null;
  const c = await Comment.findOne({ _id: id, ownerId: userId }).select('stream streamId recordingId').lean<{ stream: CommentStream; streamId?: unknown; recordingId: unknown }>();
  if (!c) return null;
  const t = c.stream === 'take' ? await takeTarget(String(c.recordingId)) : c.stream === 'edit' ? await editTarget(String(c.streamId)) : await exportTarget(String(c.streamId));
  return t && t.ownerId === userId ? t : null;
}
