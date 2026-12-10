import mongoose, { Document, Schema } from 'mongoose';
import { CRM_VENDORS, type ContactStatus, type CrmVendor } from '../utils/crmRules';

/**
 * Where one registrant stands in the host's CRM (services/crm/sync.ts): one
 * row per registrant and CRM. `state` is the sync (waiting, sent, failed,
 * needs the CRM reconnected), `contactStatus` what was last sent (registered,
 * attended, replay, no-show). `hash` fingerprints the last facts sent, so the
 * same facts are never sent twice; `externalId` is the contact at the CRM.
 * Deleted with the registrant (host removal, the retention purge, the
 * webinar, the account): docs/legal/DATA_RETENTION.md.
 */

export type SyncState = 'pending' | 'synced' | 'retrying' | 'failed' | 'reconnect';

export interface ICrmSync extends Document {
  webinarId: mongoose.Types.ObjectId;
  sessionId: mongoose.Types.ObjectId;
  registrantId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  vendor: CrmVendor;
  state: SyncState;
  contactStatus?: ContactStatus;
  externalId?: string;
  hash?: string;
  /** Attempts in the current turn (reset when a new change is queued). */
  attempts: number;
  /** Bumped for every queued change, so an older job finds it is not the current turn and does nothing. */
  seq: number;
  lastError?: string;
  nextTryAt?: Date | null;
  syncedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const CrmSyncSchema = new Schema<ICrmSync>({
  webinarId: { type: Schema.Types.ObjectId, ref: 'Webinar', required: true },
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, index: true },
  registrantId: { type: Schema.Types.ObjectId, ref: 'Registrant', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  vendor: { type: String, enum: CRM_VENDORS, required: true },
  state: { type: String, enum: ['pending', 'synced', 'retrying', 'failed', 'reconnect'], default: 'pending' },
  contactStatus: { type: String, enum: ['registered', 'attended', 'replay', 'no-show'] },
  externalId: { type: String, maxlength: 100 },
  hash: { type: String, maxlength: 64 },
  attempts: { type: Number, default: 0 },
  seq: { type: Number, default: 0 },
  lastError: { type: String, maxlength: 500 },
  nextTryAt: { type: Date, default: null },
  syncedAt: { type: Date },
}, { timestamps: true });

CrmSyncSchema.index({ registrantId: 1, vendor: 1 }, { unique: true });
CrmSyncSchema.index({ webinarId: 1, state: 1 });

export const CrmSync = mongoose.model<ICrmSync>('CrmSync', CrmSyncSchema);
