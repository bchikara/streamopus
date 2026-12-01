import mongoose, { Document, Schema } from 'mongoose';
import { WEBHOOK_EVENTS } from '../utils/webhookRules';

/**
 * Outgoing webhooks (services/webhooks/). An endpoint belongs to a workspace
 * and to the owner or admin who added it; its signing secret is sealed
 * (utils/secretBox) because it must be read to sign, and is shown in full
 * only when made or rolled. Deliveries are the log: one row per event sent
 * to one endpoint, with each attempt's answer code, kept 30 days.
 */

export interface IWebhookEndpoint extends Document {
  workspaceId: mongoose.Types.ObjectId;
  createdBy: mongoose.Types.ObjectId;
  url: string;
  description: string;
  events: string[];
  secretSealed: string;
  /** Last four characters of the secret, to tell secrets apart. */
  secretLast4: string;
  enabled: boolean;
  /** Plain words: why Cue turned it off. */
  disabledReason?: string | null;
  /** First failed attempt since the last success (turned off after 3 days of failures). */
  failingSince?: Date | null;
  lastDeliveryAt?: Date | null;
  lastStatus?: number | null;
  createdAt: Date;
  updatedAt: Date;
}

const WebhookEndpointSchema = new Schema<IWebhookEndpoint>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  url: { type: String, required: true, maxlength: 2000 },
  description: { type: String, default: '', maxlength: 120 },
  events: { type: [{ type: String, enum: [...WEBHOOK_EVENTS] }], required: true },
  secretSealed: { type: String, required: true, select: false },
  secretLast4: { type: String, required: true },
  enabled: { type: Boolean, default: true },
  disabledReason: { type: String, default: null },
  failingSince: { type: Date, default: null },
  lastDeliveryAt: { type: Date, default: null },
  lastStatus: { type: Number, default: null },
}, { timestamps: true });

WebhookEndpointSchema.index({ workspaceId: 1, enabled: 1, events: 1 });

export const WebhookEndpoint = mongoose.model<IWebhookEndpoint>('WebhookEndpoint', WebhookEndpointSchema);

export type DeliveryStatus = 'pending' | 'retrying' | 'succeeded' | 'failed';

/** `manual`: sent by Resend (Settings > Developer), not by the retry schedule. */
export interface IDeliveryAttempt { at: Date; status: number | null; error?: string; durationMs: number; manual?: boolean }

export interface IWebhookDelivery extends Document {
  endpointId: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  eventId: string;
  eventType: string;
  /** The exact JSON body sent (ids and plain fields only). */
  payload: string;
  test: boolean;
  status: DeliveryStatus;
  attempts: IDeliveryAttempt[];
  nextAttemptAt?: Date | null;
  /** The receiver's last answer, cut to 500 characters. */
  lastResponse?: string;
  purgeAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const AttemptSchema = new Schema<IDeliveryAttempt>({
  at: { type: Date, required: true },
  status: { type: Number, default: null },
  error: { type: String },
  durationMs: { type: Number, required: true },
  manual: { type: Boolean },
}, { _id: false });

const WebhookDeliverySchema = new Schema<IWebhookDelivery>({
  endpointId: { type: Schema.Types.ObjectId, ref: 'WebhookEndpoint', required: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
  eventId: { type: String, required: true },
  eventType: { type: String, required: true },
  payload: { type: String, required: true },
  test: { type: Boolean, default: false },
  status: { type: String, enum: ['pending', 'retrying', 'succeeded', 'failed'], default: 'pending' },
  attempts: { type: [AttemptSchema], default: [] },
  nextAttemptAt: { type: Date, default: null },
  lastResponse: { type: String },
  purgeAt: { type: Date, required: true },
}, { timestamps: true });

WebhookDeliverySchema.index({ endpointId: 1, createdAt: -1 });
// One delivery per event and endpoint, even when an event is emitted twice.
WebhookDeliverySchema.index({ endpointId: 1, eventId: 1 }, { unique: true });
WebhookDeliverySchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const WebhookDelivery = mongoose.model<IWebhookDelivery>('WebhookDelivery', WebhookDeliverySchema);
