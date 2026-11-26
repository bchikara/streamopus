import mongoose, { Document, Schema } from 'mongoose';

/**
 * One import from a link (Add recordings > From a link; services/urlImport/runImport.ts).
 * The desktop dialog polls it while the server downloads and reads the file.
 * Deleted 7 days after it was made; the recording it made stays.
 */
export type UrlImportState = 'queued' | 'downloading' | 'reading' | 'done' | 'failed';

export interface IUrlImport extends Document {
  userId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  url: string;
  host: string;
  name: string;
  state: UrlImportState;
  bytes: number;
  total?: number;
  maxBytes: number;
  error?: string;
  recordingId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const UrlImportSchema = new Schema<IUrlImport>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    url: { type: String, required: true, maxlength: 2048 },
    host: { type: String, required: true, maxlength: 255 },
    name: { type: String, required: true, maxlength: 200 },
    state: { type: String, enum: ['queued', 'downloading', 'reading', 'done', 'failed'], default: 'queued' },
    bytes: { type: Number, default: 0 },
    total: { type: Number },
    maxBytes: { type: Number, required: true },
    error: { type: String, maxlength: 500 },
    recordingId: { type: Schema.Types.ObjectId, ref: 'Recording' },
  },
  { timestamps: true },
);

UrlImportSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 3600 });

export const UrlImport = mongoose.model<IUrlImport>('UrlImport', UrlImportSchema);
