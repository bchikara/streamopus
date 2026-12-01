import mongoose, { Document, Schema } from 'mongoose';
import { CONNECTOR_TOOLS, type ConnectorTool } from '../services/connectors/catalogue';
import type { ConnMeta } from '../services/connectors/types';

/**
 * One person's connection to a work tool (Linear, Slack, ...) that the
 * meeting agent acts in (services/connectors/): Linear, Slack, Jira, Asana,
 * Notion, Google Calendar. Per person, never shared:
 * an action always runs as the person who approved it. Tokens (and Slack's
 * webhook address, which is itself a secret) are sealed with
 * utils/secretBox 'platform-tokens' and never leave the server; the API shows
 * only the tool, the account's name and the target. Deleted on disconnect
 * (revoked at the tool first) and with the account.
 */

export type ConnectionStatus = 'connected' | 'reconnect';

export interface IConnection extends Document {
  userId: mongoose.Types.ObjectId;
  tool: ConnectorTool;
  /** The account on the tool (Linear user id, Slack team id, Atlassian account id, Asana user gid, Notion bot id, Google sub). */
  externalId: string;
  /** "Sam Lee (Acme)" on Linear, "Acme" on Slack. */
  accountName: string;
  scopes: string[];
  accessSealed: string;
  refreshSealed?: string;
  expiresAt?: Date;
  /** Slack: the incoming webhook's address, sealed. */
  webhookSealed?: string;
  /** Where actions land: Linear team, Slack channel, Jira project, Asana project or My tasks, Notion page or database, the primary calendar. */
  target?: { id: string; name: string };
  /** Non-secret details per tool (services/connectors/types.ts ConnMeta): Slack team, Linear url key, Jira site and issue type, Asana workspace, Notion bot and target kind. */
  meta?: ConnMeta;
  /** Run this tool's proposals without asking, after a meeting the person hosted. Off by default. */
  autopilot: boolean;
  status: ConnectionStatus;
  lastError?: string;
  connectedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ConnectionSchema = new Schema<IConnection>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    tool: { type: String, enum: CONNECTOR_TOOLS, required: true },
    externalId: { type: String, required: true },
    accountName: { type: String, required: true },
    scopes: { type: [String], default: [] },
    accessSealed: { type: String, required: true, select: false },
    refreshSealed: { type: String, select: false },
    expiresAt: { type: Date },
    webhookSealed: { type: String, select: false },
    target: { type: { _id: false, id: String, name: String }, default: undefined },
    meta: {
      type: { _id: false, teamId: String, urlKey: String, siteId: String, siteUrl: String, issueTypeId: String, workspaceId: String, botId: String, targetKind: { type: String, enum: ['page', 'database'] } },
      default: undefined,
    },
    autopilot: { type: Boolean, default: false },
    status: { type: String, enum: ['connected', 'reconnect'], default: 'connected' },
    lastError: { type: String },
    connectedAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true },
);

ConnectionSchema.index({ userId: 1, tool: 1 }, { unique: true });

export const Connection = mongoose.model<IConnection>('Connection', ConnectionSchema);

/**
 * One connect in progress, like a social connect (models/SocialAccount.ts):
 * only the SHA-256 of state and of the browser-binding cookie are kept, the
 * PKCE verifier is sealed. Used once; gone after 10 minutes.
 */
export interface IConnectionOAuthState extends Document {
  stateHash: string;
  bindHash: string;
  tool: ConnectorTool;
  userId: mongoose.Types.ObjectId;
  verifierSealed?: string;
  redirectUri: string;
  /** Where to send the person back (a path in the app). */
  back: string;
  expiresAt: Date;
}

const ConnectionOAuthStateSchema = new Schema<IConnectionOAuthState>({
  stateHash: { type: String, required: true, unique: true },
  bindHash: { type: String, required: true },
  tool: { type: String, enum: CONNECTOR_TOOLS, required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  verifierSealed: { type: String },
  redirectUri: { type: String, required: true },
  back: { type: String, required: true },
  expiresAt: { type: Date, required: true },
});
ConnectionOAuthStateSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
ConnectionOAuthStateSchema.index({ userId: 1 });

export const ConnectionOAuthState = mongoose.model<IConnectionOAuthState>('ConnectionOAuthState', ConnectionOAuthStateSchema);
