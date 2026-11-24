import mongoose, { Document, Schema } from 'mongoose';

/**
 * Something the editor needs made once from one camera file, in the background (services/footage/):
 * - `steady-light` / `steady-strong`: a steadied copy of the footage (services/footage/steady.ts),
 *   played by the preview and read by every export, so what is seen while editing is what the file gets;
 * - `subject`: where the person is in the picture a few times a second (services/footage/subject.ts),
 *   which the editor turns into Keep-in-frame keyframes (utils/keepInFrame.ts).
 * The clean-sound pattern (models/CleanSound.ts): the row is also the lock that keeps two workers from
 * making the same thing at once (`beatAt` shows the maker is alive), and a result belongs to the file it
 * was made from (`sourceKey`) and the processing that made it (`engine`): when either changes it is made again.
 */

export type FootageKind = 'steady-light' | 'steady-strong' | 'subject';
export const FOOTAGE_KINDS: readonly FootageKind[] = ['steady-light', 'steady-strong', 'subject'];
export type FootageStatus = 'queued' | 'preparing' | 'ready' | 'error';
/** [t, faces [cx, cy, w, h][], motion [x, y] | null] per look (utils/keepInFrame.ts SubjectSample, stored compactly). */
export type StoredSample = [number, Array<[number, number, number, number]>, [number, number] | null];

export interface IFootageJob extends Document {
  trackId: mongoose.Types.ObjectId;
  /** So deleting a recording removes what was made from it (services/recordingPurge.ts). */
  recordingId: mongoose.Types.ObjectId;
  kind: FootageKind;
  engine: string;
  sourceKey: string;
  status: FootageStatus;
  /** 0..1 while preparing. */
  progress: number;
  /** The steadied copy (H.264 in MP4, every frame of the original at its time, with its sound). */
  key?: string;
  /** The subject's samples, `sampleFps` per second from the start of the file. */
  samples?: StoredSample[];
  sampleFps?: number;
  durationSec?: number;
  beatAt: Date;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

const FootageJobSchema = new Schema<IFootageJob>(
  {
    trackId: { type: Schema.Types.ObjectId, ref: 'Track', required: true },
    recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true, index: true },
    kind: { type: String, enum: FOOTAGE_KINDS, required: true },
    engine: { type: String, required: true },
    sourceKey: { type: String, required: true },
    status: { type: String, enum: ['queued', 'preparing', 'ready', 'error'], required: true },
    progress: { type: Number, default: 0 },
    key: { type: String },
    samples: { type: Schema.Types.Mixed },
    sampleFps: { type: Number },
    durationSec: { type: Number },
    beatAt: { type: Date, required: true },
    error: { type: String },
  },
  { timestamps: true, collection: 'footagejobs' },
);
FootageJobSchema.index({ trackId: 1, kind: 1 }, { unique: true });

export const FootageJob = mongoose.model<IFootageJob>('FootageJob', FootageJobSchema);
export default FootageJob;
