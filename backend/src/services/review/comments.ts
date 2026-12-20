import mongoose from 'mongoose';
import { Comment, MAX_COMMENT_CHARS, MAX_COMMENTS_PER_STREAM, type IComment } from '../../models/Comment';
import { mentionedIds } from '../../utils/mentions';
import { editedToSource, placeAnchor, type Placement } from '../../utils/reviewAnchor';
import { can, isAuthor, type Actor } from './access';
import type { Person } from './people';
import type { Target } from './targets';
import { readShapes, type Shape } from '../../utils/annotations';

/**
 * Reading and writing review comments for one stream (services/review/targets.ts).
 * Callers have already resolved the actor (owner, member, reviewer); every
 * write asks access.ts. Views say what the viewer may do with each comment.
 */

type Id = mongoose.Types.ObjectId;
export type CommentLean = Pick<IComment, 'parentId' | 'at' | 'end' | 'body' | 'mentions' | 'author' | 'resolved' | 'resolvedBy' | 'resolvedAt' | 'editedAt' | 'createdAt' | 'exportId' | 'internal' | 'shapes'> & { _id: Id };

export interface CommentView {
  id: string; parentId: string | null; at: number | null; end: number | null; body: string;
  author: { name: string; kind: 'owner' | 'member' | 'reviewer'; mine: boolean };
  mentions: Array<{ id: string; name: string }>; resolved: boolean; resolvedBy: string | null; createdAt: string; editedAt: string | null;
  /** Review of an export: where the comment is in this file (or that its moment was cut or its media removed). */
  place?: Placement;
  canDelete: boolean; canResolve: boolean;
  /** Team only: the owner's pages show it with a lock; a review link never receives it. */
  internal: boolean;
  /** Drawing on the frame (collab-frame-annotations), first comment of a thread only. */
  shapes?: Shape[];
}

export function streamFilter(t: Target): Record<string, unknown> {
  return { stream: t.stream, recordingId: t.recordingId, ...(t.streamId ? { streamId: t.streamId } : {}) };
}

const FIELDS = 'parentId at end body mentions author resolved resolvedBy resolvedAt editedAt createdAt exportId internal shapes';
/** What a review-link visitor may read: never an internal comment (filtered in the query, so it is never even loaded). */
const forGuests = (guest: boolean) => (guest ? { internal: { $ne: true } } : {});

/** The stream's comments; `guest` (anyone but the owner, on a review link) leaves internal ones out. */
export async function loadComments(t: Target, guest = false): Promise<CommentLean[]> {
  return Comment.find({ ...streamFilter(t), ...forGuests(guest) }).sort({ createdAt: 1 }).limit(MAX_COMMENTS_PER_STREAM)
    .select(FIELDS).lean<CommentLean[]>();
}

const kindOf = (c: CommentLean, ownerId: string): CommentView['author']['kind'] =>
  c.author.userId && String(c.author.userId) === ownerId ? 'owner' : c.author.userId ? 'member' : 'reviewer';

const authorFacts = (c: CommentLean) => ({ userId: c.author.userId ? String(c.author.userId) : null, reviewerId: c.author.reviewerId ?? null });

/** Views in thread order; `placeIn` maps edit comments onto an export's file for the review page. */
export function viewComments(rows: CommentLean[], t: Target, actor: Actor, people: Person[], placeIn?: Target, now = Date.now()): CommentView[] {
  const names = new Map(people.map((p) => [p.id, p.name]));
  const roots = new Map(rows.filter((c) => !c.parentId).map((c) => [String(c._id), c]));
  return rows.map((c) => {
    const root = c.parentId ? roots.get(String(c.parentId)) ?? c : c;
    const view: CommentView = {
      id: String(c._id), parentId: c.parentId ? String(c.parentId) : null,
      at: typeof c.at === 'number' ? c.at : null, end: typeof c.end === 'number' ? c.end : null, body: c.body,
      author: { name: c.author.name, kind: kindOf(c, t.ownerId), mine: isAuthor(actor, authorFacts(c)) },
      mentions: (c.mentions ?? []).map((id) => ({ id: String(id), name: names.get(String(id)) ?? 'Someone' })),
      resolved: Boolean(c.resolved), resolvedBy: c.resolvedBy ?? null, createdAt: new Date(c.createdAt).toISOString(),
      editedAt: c.editedAt ? new Date(c.editedAt).toISOString() : null,
      canDelete: can(actor, 'delete', now, authorFacts(c)), canResolve: !c.parentId && can(actor, 'resolve', now, authorFacts(root)),
      internal: c.internal === true,
      ...(c.shapes?.length && !c.parentId ? { shapes: c.shapes } : {}),
    };
    if (placeIn?.doc && typeof c.at === 'number' && !c.parentId) view.place = placeAnchor(placeIn.doc, c.at, typeof c.end === 'number' ? c.end : undefined, placeIn.offset ?? 0);
    return view;
  });
}

export interface NewComment { body: string; at?: number; end?: number; parentId?: string; internal?: boolean; shapes?: Shape[] }

/** The request body as a new comment, or a reason it is refused. `limit`: the stream's length (0 when unknown). */
export function parseNewComment(input: unknown, limit: number): NewComment | { error: string } {
  const b = (input ?? {}) as Record<string, unknown>;
  const body = typeof b.body === 'string' ? b.body.replace(/\r\n/g, '\n').trim() : '';
  if (!body) return { error: 'Write something first' };
  if (body.length > MAX_COMMENT_CHARS) return { error: `Keep it under ${MAX_COMMENT_CHARS} characters` };
  if (typeof b.parentId === 'string') {
    if (!mongoose.Types.ObjectId.isValid(b.parentId)) return { error: 'That thread is not here' };
    return { body, parentId: b.parentId };
  }
  const internal = b.internal === true ? { internal: true } : {};
  const drawn = readShapes(b.shapes);
  if ('error' in drawn) return drawn;
  const shapes = drawn.shapes.length ? { shapes: drawn.shapes } : {};
  const max = limit > 0 ? limit + 1 : 24 * 3600;
  const at = typeof b.at === 'number' && Number.isFinite(b.at) ? b.at : Number.NaN;
  if (!(at >= 0 && at <= max)) return { error: 'Pick a moment in the video' };
  const end = typeof b.end === 'number' && Number.isFinite(b.end) ? b.end : undefined;
  if (end !== undefined && !(end > at && end <= max)) return { error: 'The end of the range must be after its start' };
  return { body, at: Math.round(at * 1000) / 1000, ...(end !== undefined ? { end: Math.round(end * 1000) / 1000 } : {}), ...internal, ...shapes };
}

/** Moves a time on an export's file onto its edit's source axis. Other streams keep their own clock. */
export function anchorFor(t: Target, viaExport: boolean, at: number, end?: number): { at: number; end?: number } {
  if (!viaExport || !t.doc) return { at, ...(end !== undefined ? { end } : {}) };
  const off = t.offset ?? 0;
  const a = editedToSource(t.doc, at + off);
  const e = end !== undefined ? editedToSource(t.doc, end + off) : undefined;
  return { at: a, ...(e !== undefined && e > a ? { end: e } : {}) };
}

export interface AuthorInput { userId?: string; reviewerId?: string; shareId?: string; name: string }

/**
 * `guest`: written through a review link by anyone but the owner. A guest
 * never writes an internal comment and cannot reply to one (it is not there
 * for them: 404). A reply takes its thread's `internal`.
 */
export async function createComment(t: Target, input: NewComment, author: AuthorInput, people: Person[], viaExport = false, guest = false): Promise<IComment | { error: string; status: number }> {
  const filter = streamFilter(t);
  if ((await Comment.countDocuments(filter)) >= MAX_COMMENTS_PER_STREAM) return { error: 'This has as many comments as it can hold', status: 409 };
  let time: { at?: number; end?: number } = {};
  let internal = !guest && input.internal === true;
  if (input.parentId) {
    const parent = await Comment.findOne({ _id: input.parentId, ...filter, ...forGuests(guest) }).select('parentId internal').lean<{ parentId?: Id; internal?: boolean }>();
    if (!parent) return { error: 'That thread is not here', status: 404 };
    if (parent.parentId) return { error: 'Reply to the first comment of the thread', status: 400 };
    internal = parent.internal === true;
  } else {
    time = anchorFor(t, viaExport, input.at ?? 0, input.end);
  }
  const mentions = mentionedIds(input.body, people).map((id) => new mongoose.Types.ObjectId(id));
  return Comment.create({
    ownerId: t.ownerId, projectId: t.projectId, recordingId: t.recordingId, stream: t.stream, streamId: t.streamId,
    editId: t.editId, ...(viaExport ? { exportId: t.exportId } : {}), ...(input.parentId ? { parentId: input.parentId } : {}), ...time,
    body: input.body, mentions, ...(internal ? { internal: true } : {}), ...(!input.parentId && input.shapes?.length ? { shapes: input.shapes } : {}),
    author: { name: author.name, ...(author.userId ? { userId: author.userId } : {}), ...(author.reviewerId ? { reviewerId: author.reviewerId } : {}), ...(author.shareId ? { shareId: author.shareId } : {}) },
  });
}

/** One comment of the stream; a guest never finds an internal one. */
export async function findInStream(t: Target, id: unknown, guest = false): Promise<CommentLean | null> {
  if (typeof id !== 'string' || !mongoose.Types.ObjectId.isValid(id)) return null;
  return Comment.findOne({ _id: id, ...streamFilter(t), ...forGuests(guest) }).select(FIELDS).lean<CommentLean>();
}

/** Resolve or reopen a thread (its first comment). */
export async function setResolved(id: Id, resolved: boolean, by: string): Promise<void> {
  await Comment.updateOne({ _id: id, parentId: { $exists: false } }, resolved ? { $set: { resolved: true, resolvedAt: new Date(), resolvedBy: by.slice(0, 80) } } : { $set: { resolved: false }, $unset: { resolvedAt: 1, resolvedBy: 1 } });
}

/** The author changes their words; mentions are read again (new ones are not notified twice: dedupe keys). */
export async function editBody(id: Id, body: string, people: Person[]): Promise<void> {
  const mentions = mentionedIds(body, people).map((m) => new mongoose.Types.ObjectId(m));
  await Comment.updateOne({ _id: id }, { $set: { body, mentions, editedAt: new Date() } });
}

/** Deleting the first comment of a thread deletes its replies too. */
export async function deleteComment(c: CommentLean): Promise<void> {
  await Comment.deleteMany(c.parentId ? { _id: c._id } : { $or: [{ _id: c._id }, { parentId: c._id }] });
}

/** Can this actor do `action` on `c` (resolve checks the thread's first comment)? */
export function allowed(actor: Actor, action: 'delete' | 'resolve', c: CommentLean, now = Date.now()): boolean {
  return can(actor, action, now, authorFacts(c));
}
