import mongoose, { Schema } from 'mongoose';

/**
 * The editor's save log (tracker collab-coediting, phase 2): one row per
 * stored revision of an edit, saying who saved it, which parts changed and
 * which stretches were cut or brought back. Never the document. An editor
 * that reconnects asks for the rows after the revision it last saw
 * (socket `edit:join {since}`) and replays them: who changed what is shown,
 * then the document is read once. Rows go after a day (TTL); a longer gap
 * just reads the document.
 */

export interface LoggedRange { from: number; to: number }
export interface IEditSaveLog {
  editId: mongoose.Types.ObjectId;
  rev: number;
  byId: mongoose.Types.ObjectId;
  byName: string;
  parts: string[];
  renamed: boolean;
  cut: LoggedRange[];
  restored: LoggedRange[];
  at: Date;
}

const RangeSchema = new Schema<LoggedRange>({ from: Number, to: Number }, { _id: false });

const EditSaveLogSchema = new Schema<IEditSaveLog>({
  editId: { type: Schema.Types.ObjectId, required: true },
  rev: { type: Number, required: true },
  byId: { type: Schema.Types.ObjectId, required: true },
  byName: { type: String, default: '' },
  parts: { type: [String], default: [] },
  renamed: { type: Boolean, default: false },
  cut: { type: [RangeSchema], default: [] },
  restored: { type: [RangeSchema], default: [] },
  at: { type: Date, default: Date.now },
});

EditSaveLogSchema.index({ editId: 1, rev: 1 }, { unique: true });
EditSaveLogSchema.index({ at: 1 }, { expireAfterSeconds: 24 * 3600 });

export const EditSaveLog = mongoose.model<IEditSaveLog>('EditSaveLog', EditSaveLogSchema);
