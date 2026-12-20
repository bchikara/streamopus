import mongoose, { Document, Schema } from 'mongoose';
import { ANNOTATION_COLOURS, ANNOTATION_TOOLS, type Shape } from '../utils/annotations';

/**
 * A review comment (Frame.io / Descript style) at a moment of a take or an
 * edit, optionally over a range, with replies (`parentId`), resolve/reopen and
 * @mentions. Stream:
 * - 'take': `at`/`end` are seconds of the take (recordingId).
 * - 'edit': `at`/`end` are SOURCE seconds (utils/reviewAnchor.ts), so the
 *   comment follows the content through cuts. Comments written on an export of
 *   the edit (`exportId`) are mapped onto the same axis.
 * - 'export': an export with no edit document; seconds of the file.
 * Replies keep the thread's stream and carry no time of their own.
 * Kept until the comment, its take/edit, or the owner's account is deleted
 * (docs/legal/DATA_RETENTION.md).
 */

export const COMMENT_STREAMS = ['take', 'edit', 'export'] as const;
export type CommentStream = (typeof COMMENT_STREAMS)[number];
export const MAX_COMMENT_CHARS = 2000;
export const MAX_COMMENTS_PER_STREAM = 2000;

export interface ICommentAuthor {
  /** An account (the owner, or a signed-in person holding the link). */
  userId?: mongoose.Types.ObjectId;
  /** Reviewer without an account: hash of their browser key, scoped to the link (utils/reviewToken.ts). */
  reviewerId?: string;
  shareId?: mongoose.Types.ObjectId;
  name: string;
}

export interface IComment extends Document {
  ownerId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  recordingId: mongoose.Types.ObjectId;
  stream: CommentStream;
  /** The edit or export the stream belongs to (absent for 'take'). */
  streamId?: mongoose.Types.ObjectId;
  editId?: mongoose.Types.ObjectId;
  exportId?: mongoose.Types.ObjectId;
  parentId?: mongoose.Types.ObjectId;
  at?: number;
  end?: number;
  body: string;
  mentions: mongoose.Types.ObjectId[];
  author: ICommentAuthor;
  resolved: boolean;
  resolvedAt?: Date;
  resolvedBy?: string;
  editedAt?: Date;
  /** Team only (collab-internal-comments): never read for anyone on a review link. Replies take their thread's. */
  internal?: boolean;
  /** Drawing on the frame at `at` (collab-frame-annotations): vector shapes in frame fractions, validated by utils/annotations.ts. First comment of a thread only. */
  shapes?: Shape[];
  createdAt: Date;
  updatedAt: Date;
}

const AuthorSchema = new Schema<ICommentAuthor>({
  userId: { type: Schema.Types.ObjectId, ref: 'User' },
  reviewerId: { type: String, maxlength: 64 },
  shareId: { type: Schema.Types.ObjectId, ref: 'ShareLink' },
  name: { type: String, required: true, maxlength: 80 },
}, { _id: false });

const CommentSchema = new Schema<IComment>({
  ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
  recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true },
  stream: { type: String, enum: COMMENT_STREAMS, required: true },
  streamId: { type: Schema.Types.ObjectId },
  editId: { type: Schema.Types.ObjectId, ref: 'Edit' },
  exportId: { type: Schema.Types.ObjectId, ref: 'Export' },
  parentId: { type: Schema.Types.ObjectId, ref: 'Comment' },
  at: { type: Number, min: 0 },
  end: { type: Number, min: 0 },
  body: { type: String, required: true, maxlength: MAX_COMMENT_CHARS },
  mentions: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  author: { type: AuthorSchema, required: true },
  resolved: { type: Boolean, default: false },
  resolvedAt: { type: Date },
  resolvedBy: { type: String, maxlength: 80 },
  editedAt: { type: Date },
  internal: { type: Boolean },
  shapes: {
    type: [{ _id: false, t: { type: String, enum: ANNOTATION_TOOLS, required: true }, c: { type: String, enum: ANNOTATION_COLOURS, required: true }, p: [{ type: Number, min: 0, max: 1 }] }],
    default: undefined,
  },
}, { timestamps: true });

CommentSchema.index({ stream: 1, recordingId: 1, streamId: 1, createdAt: 1 });
CommentSchema.index({ parentId: 1 });
CommentSchema.index({ ownerId: 1 });
CommentSchema.index({ 'author.userId': 1 });
CommentSchema.index({ editId: 1 });

export const Comment = mongoose.model<IComment>('Comment', CommentSchema);
