import type { CrmContact, CrmVendor } from '../../utils/crmRules';
import type { Http } from '../connectors/types';

/**
 * One shape for the three CRM adapters (hubspotApi.ts, salesforceApi.ts,
 * mailchimpApi.ts), so connections.ts and sync.ts never branch on a vendor's
 * name. Errors are the meeting tools' ConnectorError (transient = try again
 * later, auth = refresh the token once, reconnect = connect again, fatal =
 * stop and say why), every call through an injected `Http` (fetch in the
 * server, the stub in tests: services/crm/stub/).
 */

export { ConnectorError, isConnectorError, asRecord, asString, asNumber, jsonOf, type Http } from '../connectors/types';

export interface CrmCreds { clientId: string; clientSecret: string }

/** What a vendor handed over at connect (plain; sealed before storing). */
export interface CrmGrant {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date;
  externalId: string;
  accountName: string;
  /** Salesforce instance or Mailchimp data-centre API host. */
  apiBase?: string;
}

export interface AuthInput { creds: CrmCreds; redirectUri: string; state: string; challenge?: string; loginUrl: string }
export interface ExchangeInput { creds: CrmCreds; code: string; redirectUri: string; verifier?: string; loginUrl: string; now?: number }

/** A working connection for one call. */
export interface CrmLink { token: string; apiBase?: string }

export interface UpsertInput {
  contact: CrmContact;
  /** The contact id this registrant got last time, tried first. */
  externalId?: string;
  /** Mailchimp audience. */
  listId: string;
}

export interface CrmAdapter {
  vendor: CrmVendor;
  auth: 'oauth' | 'api-key';
  pkce: boolean;
  authUrl?(x: AuthInput): string;
  exchange?(http: Http, x: ExchangeInput): Promise<CrmGrant>;
  refresh?(http: Http, creds: CrmCreds, refreshToken: string, loginUrl: string, now: number): Promise<Omit<CrmGrant, 'externalId' | 'accountName'>>;
  revoke?(http: Http, creds: CrmCreds, token: string, loginUrl: string): Promise<boolean>;
  /** API-key vendors: checks the key and reads the account. */
  connectKey?(http: Http, key: string): Promise<CrmGrant>;
  /** Mailchimp audiences to pick from. */
  lists?(http: Http, link: CrmLink): Promise<Array<{ id: string; name: string }>>;
  /** Create or update the contact by email; answers the contact's id at the vendor. Idempotent: the same input twice leaves one contact. */
  upsert(http: Http, link: CrmLink, x: UpsertInput): Promise<{ externalId: string }>;
}

export const LIVE_LINE = (c: CrmContact): string => {
  const live = c.liveMinutes ? ` (${c.liveMinutes} live minutes)` : '';
  const replay = c.replayMinutes ? ` (${c.replayMinutes} replay minutes)` : '';
  const what = { registered: 'Registered', attended: `Attended${live}`, replay: `Watched the replay${replay}`, 'no-show': 'Did not attend' }[c.status];
  return `Cue webinar "${c.webinarTitle}": ${what}`;
};
