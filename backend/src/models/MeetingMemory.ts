import mongoose, { Document, Schema } from 'mongoose';
import { withSoftDelete, type ISoftDeleted } from './trash';

/**
 * One thing Cue remembers for one person across their meetings (tracker
 * mtg-memory, services/meetingMemory.ts): a meeting's gist, a decision, an
 * action item (open or done), a fact someone said about themselves, or a note
 * the person wrote. Private to its owner (`userId`): never shown to anyone
 * else. Built from meetings the owner hosts (on by default) or chose to
 * remember; the owner edits or forgets any row, turns memory off, or forgets
 * one meeting. Deleted with the meeting, its session, or the owner's account;
 * in the owner's account export (docs/legal/DATA_RETENTION.md).
 */

export type MemoryKind = 'summary' | 'decision' | 'commitment' | 'person' | 'note';
/** auto: read by rules; ai: written by the language model; edited: changed by the owner after; manual: written by the owner. */
export type MemorySource = 'auto' | 'ai' | 'edited' | 'manual';

export interface IMemoryPerson { userId?: string; name: string }

export interface IMeetingMemory extends Document, ISoftDeleted {
  userId: mongoose.Types.ObjectId;
  kind: MemoryKind;
  text: string;
  /** The people it is about (the meeting's other people for a gist; the owner of an action item; the speaker of a fact). */
  about: IMemoryPerson[];
  meetingId?: mongoose.Types.ObjectId;
  sessionId?: mongoose.Types.ObjectId;
  meetingName?: string;
  meetingAt?: Date;
  /** Same-name meetings in the same show (utils/meetingMemory.ts seriesKey). */
  series?: string;
  lineId?: string;
  startMs?: number;
  /** Where in the meeting it came from (`s`, `d:<id>`, `a:<id>`, `r:<hash>`, `x:<hash>`), so a rebuild updates instead of adding. */
  key?: string;
  owner?: string;
  ownerUserId?: string;
  due?: string;
  done?: boolean;
  source: MemorySource;
  /** The owner forgot it: the text is emptied and only the key stays, so a rebuild of the meeting does not bring it back. */
  forgotten: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export const MEMORY_TEXT_MAX = 600;

const MeetingMemorySchema = new Schema<IMeetingMemory>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: ['summary', 'decision', 'commitment', 'person', 'note'], required: true },
    text: { type: String, default: '', maxlength: MEMORY_TEXT_MAX },
    about: { type: [{ _id: false, userId: String, name: String }], default: [] },
    meetingId: { type: Schema.Types.ObjectId, ref: 'Meeting', index: true },
    sessionId: { type: Schema.Types.ObjectId, ref: 'Session', index: true },
    meetingName: { type: String, maxlength: 200 },
    meetingAt: { type: Date },
    series: { type: String, maxlength: 240 },
    lineId: { type: String },
    startMs: { type: Number },
    key: { type: String, maxlength: 80 },
    owner: { type: String, maxlength: 200 },
    ownerUserId: { type: String },
    due: { type: String },
    done: { type: Boolean },
    source: { type: String, enum: ['auto', 'ai', 'edited', 'manual'], required: true },
    forgotten: { type: Boolean, default: false },
  },
  { timestamps: true },
);

MeetingMemorySchema.index({ userId: 1, forgotten: 1, meetingAt: -1 });
MeetingMemorySchema.index({ userId: 1, 'about.userId': 1 });
MeetingMemorySchema.index({ userId: 1, meetingId: 1, key: 1 }, { unique: true, partialFilterExpression: { key: { $type: 'string' } } });

// The Trash (agent-soft-delete, models/trash.ts): hidden from every read while deleted.
withSoftDelete(MeetingMemorySchema);
export default mongoose.model<IMeetingMemory>('MeetingMemory', MeetingMemorySchema);
