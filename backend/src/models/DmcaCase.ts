import mongoose, { Document, Schema } from 'mongoose';
import type { ReportTarget } from './TrustReport';
import { TARGET_KINDS } from '../utils/trustRules';

/**
 * One DMCA notice and what came of it (services/trust/dmca.ts):
 * received -> actioned (material taken down, a strike on the owner) or
 * rejected (incomplete or not on Cue); then, if the owner sends a
 * counter-notice, countered (forwarded to the complainant; restore allowed
 * from `restoreAfter`) -> restored (strike lifted) or upheld (the complainant
 * said they filed suit). The notice's personal data is kept 3 years for the
 * record (TTL `purgeAt`, set when the case closes).
 */

export type DmcaStatus = 'received' | 'actioned' | 'rejected' | 'countered' | 'restored' | 'upheld';
export const DMCA_STATUSES: readonly DmcaStatus[] = ['received', 'actioned', 'rejected', 'countered', 'restored', 'upheld'];

export interface DmcaParty { name: string; address: string; phone: string; email: string; signature: string }

export interface IDmcaCase extends Document {
  status: DmcaStatus;
  complainant: DmcaParty & { onBehalfOf?: string };
  work: string;
  urls: string[];
  /** The Cue items the links resolved to (filled on receipt, by ids). */
  targets: ReportTarget[];
  ownerId?: mongoose.Types.ObjectId | null;
  ipHash: string;
  /** Whether this case counts as a strike on the owner (cleared when restored). */
  strike: boolean;
  counter?: (DmcaParty & { explanation: string; at: Date; forwardedAt?: Date }) | null;
  restoreAfter?: Date | null;
  note?: string;
  handledBy?: mongoose.Types.ObjectId;
  actionedAt?: Date;
  closedAt?: Date;
  purgeAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const party = {
  name: { type: String, maxlength: 120 },
  address: { type: String, maxlength: 400 },
  phone: { type: String, maxlength: 40 },
  email: { type: String, maxlength: 254 },
  signature: { type: String, maxlength: 120 },
};

const TargetSchema = new Schema<ReportTarget>({
  kind: { type: String, enum: [...TARGET_KINDS], required: true },
  id: { type: Schema.Types.ObjectId },
  editId: { type: Schema.Types.ObjectId },
  ownerId: { type: Schema.Types.ObjectId, ref: 'User' },
  label: { type: String, maxlength: 300, default: '' },
  url: { type: String, maxlength: 2048 },
}, { _id: false });

const DmcaCaseSchema = new Schema<IDmcaCase>({
  status: { type: String, enum: [...DMCA_STATUSES], default: 'received' },
  complainant: { ...party, onBehalfOf: { type: String, maxlength: 200 } },
  work: { type: String, maxlength: 2000, required: true },
  urls: { type: [String], default: [] },
  targets: { type: [TargetSchema], default: [] },
  ownerId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  ipHash: { type: String, maxlength: 64, required: true },
  strike: { type: Boolean, default: false },
  counter: {
    type: new Schema({ ...party, explanation: { type: String, maxlength: 2000 }, at: Date, forwardedAt: Date }, { _id: false }),
    default: null,
  },
  restoreAfter: { type: Date, default: null },
  note: { type: String, maxlength: 1000 },
  handledBy: { type: Schema.Types.ObjectId, ref: 'User' },
  actionedAt: { type: Date },
  closedAt: { type: Date },
  purgeAt: { type: Date },
}, { timestamps: true });

DmcaCaseSchema.index({ status: 1, createdAt: -1 });
DmcaCaseSchema.index({ ownerId: 1, strike: 1, actionedAt: -1 });
DmcaCaseSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const DmcaCase = mongoose.model<IDmcaCase>('DmcaCase', DmcaCaseSchema);
