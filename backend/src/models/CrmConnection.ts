import mongoose, { Document, Schema } from 'mongoose';
import { CRM_VENDORS, type CrmVendor } from '../utils/crmRules';

/**
 * One host's connection to a CRM (HubSpot, Salesforce, Mailchimp) that their
 * webinar registrants are sent to (services/crm/). Per person, like meeting
 * tools (models/Connection.ts): tokens and API keys are sealed with
 * utils/secretBox 'platform-tokens', never selected by default and never sent
 * to the browser; the API shows only the vendor, the account's name and the
 * status. Revoked at the vendor (where it has a revoke) and deleted on
 * disconnect and with the account.
 */

export type CrmConnectionStatus = 'connected' | 'reconnect';

export interface ICrmConnection extends Document {
  userId: mongoose.Types.ObjectId;
  vendor: CrmVendor;
  /** HubSpot portal id, Salesforce org id, Mailchimp account id. */
  externalId: string;
  accountName: string;
  accessSealed: string;
  refreshSealed?: string;
  expiresAt?: Date;
  /** Salesforce: the org's own API host (https://<my-domain>.my.salesforce.com); Mailchimp: the data centre's API host. Checked shape, never free text. */
  apiBase?: string;
  status: CrmConnectionStatus;
  lastError?: string;
  connectedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const CrmConnectionSchema = new Schema<ICrmConnection>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  vendor: { type: String, enum: CRM_VENDORS, required: true },
  externalId: { type: String, required: true },
  accountName: { type: String, required: true, maxlength: 200 },
  accessSealed: { type: String, required: true, select: false },
  refreshSealed: { type: String, select: false },
  expiresAt: { type: Date },
  apiBase: { type: String, maxlength: 200 },
  status: { type: String, enum: ['connected', 'reconnect'], default: 'connected' },
  lastError: { type: String, maxlength: 500 },
  connectedAt: { type: Date, default: () => new Date() },
}, { timestamps: true });

CrmConnectionSchema.index({ userId: 1, vendor: 1 }, { unique: true });

export const CrmConnection = mongoose.model<ICrmConnection>('CrmConnection', CrmConnectionSchema);

/** One CRM connect in progress: only SHA-256 of state and of the browser-binding cookie; the PKCE verifier sealed. Used once; gone after 10 minutes. */
export interface ICrmOAuthState extends Document {
  stateHash: string;
  bindHash: string;
  vendor: CrmVendor;
  userId: mongoose.Types.ObjectId;
  verifierSealed?: string;
  redirectUri: string;
  /** Where to send the person back: a webinar's page (its session id), or Settings. */
  back: string;
  expiresAt: Date;
}

const CrmOAuthStateSchema = new Schema<ICrmOAuthState>({
  stateHash: { type: String, required: true, unique: true },
  bindHash: { type: String, required: true },
  vendor: { type: String, enum: CRM_VENDORS, required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  verifierSealed: { type: String },
  redirectUri: { type: String, required: true },
  back: { type: String, required: true },
  expiresAt: { type: Date, required: true },
});
CrmOAuthStateSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const CrmOAuthState = mongoose.model<ICrmOAuthState>('CrmOAuthState', CrmOAuthStateSchema);
