import mongoose, { Document, Schema } from 'mongoose';
import { randomBytes } from 'crypto';
import { DEFAULT_OFFSETS, DEFAULT_RETENTION_DAYS, FIELD_TYPES, type WebinarField } from '../utils/webinarRules';
import type { PageDesign } from '../utils/webinarPageRules';
import type { WebinarCrm } from '../utils/crmRules';
import { AUDIENCE_DEFAULTS } from '../utils/audienceRules';
import { DEFAULT_DESIGN, type CertificateDesign } from '../utils/certificateRules';
import { RECORDING_POLICY_DEFAULTS, type RecordingPolicy } from '../utils/recordingPolicy';
import { MUSIC_BEDS, WAITING_DEFAULTS, type WaitingRoomSettings } from '../utils/waitingRoomRules';
import { withTakedown, type ITakedown } from './takedown';
import { REFUND_POLICIES, TICKET_CURRENCIES, TICKET_DEFAULTS, type TicketSettings } from '../utils/payments/ticketRules';

/**
 * Audience registration for one booked session (a webinar or live show): the
 * public page's settings, the reminder plan, the replay, and what was already
 * emailed. One per session. Registrants are in models/Registrant.ts.
 */
export interface IWebinar extends Document, ITakedown {
  userId: mongoose.Types.ObjectId;
  sessionId: mongoose.Types.ObjectId;
  /** The public page's address: /register/<publicId>. */
  publicId: string;
  open: boolean;
  /** Most people who can register; null = no limit. */
  capacity?: number | null;
  /** How many have registered (counted atomically against capacity). */
  registered: number;
  fields: WebinarField[];
  brandId?: mongoose.Types.ObjectId | null;
  /** Where viewers watch live (a YouTube video or live link embeds; anything else is linked). */
  watchUrl?: string;
  /** Minutes before the start. */
  reminderOffsets: number[];
  liveEmail: boolean;
  replay: { enabled: boolean; exportId?: mongoose.Types.ObjectId | null; expiresDays?: number | null };
  /** Registrants are deleted this many days after the show unless the host exported them. */
  retentionDays: number;
  exportedAt?: Date;
  /** Reminder claims: reminderKey(offset) -> the start (ms) it was sent for. */
  sent: Record<string, number>;
  liveSentFor?: number;
  replaySentAt?: Date;
  /** Registrants deleted by the retention sweep. */
  purgedAt?: Date;
  /** Attendance certificate design and rule (utils/certificateRules.ts). */
  certificate: CertificateDesign;
  /**
   * Large-audience view-only mode (utils/audienceRules.ts): registrants watch
   * Cue's own HLS feed and talk back by chat, Q&A, polls and a raised hand.
   * `streamKey` names the feed on the media server; never sent to the host's
   * page, only to an admitted watcher as part of the player address.
   */
  audience: { enabled: boolean; capacity: number; chat: boolean; streamKey?: string };
  /** Paid tickets and paid replays (utils/payments/ticketRules.ts), sold on the host's Stripe account. */
  tickets: TicketSettings;
  /** Members-only (utils/payments/memberRules.ts): only the host's members (of these tiers; none = any) open it, through their member page. */
  members?: { only: boolean; tierIds: mongoose.Types.ObjectId[] };
  /** The starting-soon scene, its music and pre-show chat (utils/waitingRoomRules.ts). */
  waitingRoom?: WaitingRoomSettings;
  /** Who may record and where copies are kept, and the viewer watermark (utils/recordingPolicy.ts). */
  recordingPolicy?: RecordingPolicy;
  /** The custom page address /register/<slug> (utils/webinarPageRules.ts readSlug); absent = only the random publicId. */
  slug?: string | null;
  /** Cover, speakers, agenda, thank-you message and redirect, theme (utils/webinarPageRules.ts, sanitized before saving). */
  page?: Partial<PageDesign>;
  /** Where registrants go: HubSpot, Salesforce or Mailchimp, the field mapping, what is sent (utils/crmRules.ts). */
  crm?: Partial<WebinarCrm>;
  /** The booked start the after-show CRM pass (attended / no-show) ran for, claimed atomically (services/crm/sync.ts). */
  crmAfterShowFor?: number;
  createdAt: Date;
  updatedAt: Date;
}

const FieldSchema = new Schema<WebinarField>({
  id: { type: String, required: true },
  type:{ type: String, enum: [...FIELD_TYPES], required: true },
  label: { type: String, required: true, maxlength: 400 },
  required: { type: Boolean, default: false },
  options: { type: [String], default: [] },
}, { _id: false });

const WebinarSchema = new Schema<IWebinar>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, unique: true },
  publicId: { type: String, required: true, unique: true, default: () => randomBytes(9).toString('base64url') },
  open: { type: Boolean, default: true },
  capacity: { type: Number, default: null },
  registered: { type: Number, default: 0 },
  fields: { type: [FieldSchema], default: [] },
  brandId: { type: Schema.Types.ObjectId, ref: 'Brand', default: null },
  watchUrl: { type: String, trim: true, maxlength: 500 },
  reminderOffsets: { type: [Number], default: () => [...DEFAULT_OFFSETS] },
  liveEmail: { type: Boolean, default: true },
  replay: {
    enabled: { type: Boolean, default: true },
    exportId: { type: Schema.Types.ObjectId, ref: 'Export', default: null },
    expiresDays: { type: Number, default: null },
  },
  retentionDays: { type: Number, default: DEFAULT_RETENTION_DAYS },
  exportedAt: { type: Date },
  sent: { type: Schema.Types.Mixed, default: () => ({}) },
  liveSentFor: { type: Number },
  replaySentAt: { type: Date },
  purgedAt: { type: Date },
  certificate: {
    enabled: { type: Boolean, default: DEFAULT_DESIGN.enabled },
    minMinutes: { type: Number, default: null },
    replayCounts: { type: Boolean, default: DEFAULT_DESIGN.replayCounts },
    title: { type: String, default: DEFAULT_DESIGN.title },
    body: { type: String, default: DEFAULT_DESIGN.body },
    signName: { type: String, default: '' },
    signTitle: { type: String, default: '' },
    signImage: { type: String, default: '' },
    layout: { type: String, enum: ['classic', 'modern'], default: DEFAULT_DESIGN.layout },
    paper: { type: String, enum: ['a4', 'letter'], default: DEFAULT_DESIGN.paper },
    autoSend: { type: Boolean, default: DEFAULT_DESIGN.autoSend },
  },
  audience: {
    enabled: { type: Boolean, default: AUDIENCE_DEFAULTS.enabled },
    capacity: { type: Number, default: AUDIENCE_DEFAULTS.capacity },
    chat: { type: Boolean, default: AUDIENCE_DEFAULTS.chat },
    // Set once by services/audience/feed.ts streamKeyOf (no default: a default on read would differ each time).
    streamKey: { type: String },
  },
  members: {
    only: { type: Boolean, default: false },
    tierIds: { type: [Schema.Types.ObjectId], default: [] },
  },
  tickets: {
    enabled: { type: Boolean, default: TICKET_DEFAULTS.enabled },
    price: { type: Number, default: TICKET_DEFAULTS.price },
    currency: { type: String, enum: [...TICKET_CURRENCIES], default: TICKET_DEFAULTS.currency },
    refundPolicy: { type: String, enum: [...REFUND_POLICIES], default: TICKET_DEFAULTS.refundPolicy },
    replaySales: { type: Boolean, default: TICKET_DEFAULTS.replaySales },
  },
  waitingRoom: {
    opensMin: { type: Number, default: WAITING_DEFAULTS.opensMin },
    chat: { type: Boolean, default: WAITING_DEFAULTS.chat },
    music: {
      kind: { type: String, enum: ['none', 'bed', 'upload'], default: WAITING_DEFAULTS.music.kind },
      bed: { type: String, enum: [...MUSIC_BEDS], default: WAITING_DEFAULTS.music.bed },
      soundId: { type: String, default: null },
      volume: { type: Number, default: WAITING_DEFAULTS.music.volume },
    },
  },
  recordingPolicy: {
    hostOnly: { type: Boolean, default: RECORDING_POLICY_DEFAULTS.hostOnly },
    guestLocal: { type: Boolean, default: RECORDING_POLICY_DEFAULTS.guestLocal },
    watermark: { type: Boolean, default: RECORDING_POLICY_DEFAULTS.watermark },
  },
  slug: { type: String, default: undefined, maxlength: 60 },
  page: { type: Schema.Types.Mixed, default: undefined },
  crm: { type: Schema.Types.Mixed, default: undefined },
  crmAfterShowFor: { type: Number },
}, { timestamps: true, minimize: false });

withTakedown(WebinarSchema);
WebinarSchema.index({ slug: 1 }, { unique: true, partialFilterExpression: { slug: { $type: 'string' } } });

export default mongoose.model<IWebinar>('Webinar', WebinarSchema);
