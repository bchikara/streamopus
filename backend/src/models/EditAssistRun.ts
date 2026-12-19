import mongoose, { Document, Schema } from 'mongoose';

/**
 * One "Ask the editor" request (services/editAssist): what was asked, who
 * answered it (rules or AI), the proposals exactly as validated, and which of
 * them the person applied. The proposals are the contract: applying names
 * their ids, and nothing outside them can be recorded as applied. A run
 * nobody applied goes after a day; an applied one stays a year as the AI
 * activity log's line (services/aiActivity).
 */
export interface IEditAssistRun extends Document {
  userId: mongoose.Types.ObjectId;
  editId: mongoose.Types.ObjectId;
  recordingId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  editName: string;
  prompt: string;
  source: 'rules' | 'ai';
  proposals: Array<Record<string, unknown>>;
  dropped: number;
  applied: Array<{ id: string; kind: string; title: string; at: Date }>;
  appliedAt?: Date;
  expiresAt: Date;
  createdAt: Date;
}

const DAY_MS = 86_400_000;
export const RUN_KEEP_MS = DAY_MS;
export const APPLIED_KEEP_MS = 365 * DAY_MS;

const EditAssistRunSchema = new Schema<IEditAssistRun>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  editId: { type: Schema.Types.ObjectId, ref: 'Edit', required: true },
  recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true },
  projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
  editName: { type: String, default: '' },
  prompt: { type: String, required: true },
  source: { type: String, enum: ['rules', 'ai'], required: true },
  proposals: { type: Schema.Types.Mixed, default: [] },
  dropped: { type: Number, default: 0 },
  applied: { type: [{ _id: false, id: String, kind: String, title: String, at: Date }], default: [] },
  appliedAt: { type: Date },
  expiresAt: { type: Date, required: true },
  createdAt: { type: Date, default: Date.now },
}, { minimize: false });

EditAssistRunSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
EditAssistRunSchema.index({ projectId: 1, appliedAt: -1 });
EditAssistRunSchema.index({ userId: 1, editId: 1, createdAt: -1 });

export const EditAssistRun = mongoose.model<IEditAssistRun>('EditAssistRun', EditAssistRunSchema);
