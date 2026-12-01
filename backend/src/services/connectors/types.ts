/**
 * Shared shapes for connected tools. Every call goes through an injected
 * `Http` (fetch in the server, a stub in the checks), like publishing
 * (services/social/types.ts), whose JSON helpers are reused.
 */

export { asNumber, asRecord, asString, jsonOf, type Http } from '../social/types';

/**
 * Why a tool call failed: try again later (transient), refresh the token once
 * (auth), connect again (reconnect), or stop and say why (fatal).
 * `message` is plain words for the person.
 */
export type ConnectorErrorKind = 'transient' | 'auth' | 'reconnect' | 'fatal';

export class ConnectorError extends Error {
  constructor(public kind: ConnectorErrorKind, message: string, public status = 0) {
    super(message);
    this.name = 'ConnectorError';
  }
}

export const isConnectorError = (e: unknown): e is ConnectorError => e instanceof ConnectorError;

/** What a tool handed over when the person connected (plain; sealed before storing). */
export interface Grant {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date;
  scopes: string[];
  /** Slack: the channel picked on Slack's page and its webhook. */
  webhook?: { url: string; channelId: string; channel: string };
  team?: { id: string; name: string };
  /** What else the tool handed over with the token (Notion: bot id, workspace, owner). */
  extra?: Record<string, string>;
}

/** Non-secret details kept with a connection (models/Connection.ts meta). */
export interface ConnMeta {
  /** Slack team id (channel links). */
  teamId?: string;
  /** Linear workspace url key. */
  urlKey?: string;
  /** Jira: the Atlassian site (cloud id) and its address, and the issue type used in the picked project. */
  siteId?: string;
  siteUrl?: string;
  issueTypeId?: string;
  /** Asana: the workspace of the picked project. */
  workspaceId?: string;
  /** Notion: the integration's bot user (who made a page) and what the target is. */
  botId?: string;
  targetKind?: 'page' | 'database';
}

/** One place an action can land, for the Settings picker. `group` is the site or workspace it sits in. */
export interface Target { id: string; name: string; group?: string; meta?: ConnMeta }

/** Who the connection is on the tool, and where actions land by default. */
export interface ToolProfile {
  externalId: string;
  accountName: string;
  target?: { id: string; name: string };
  meta?: ConnMeta;
}

export const RECONNECT_MESSAGE = 'Cue no longer has access. Reconnect it in Settings > Connected tools.';
