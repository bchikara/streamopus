import { env } from './env';
import { bool, optional } from './envReaders';

/**
 * Settings for webinar CRM sync (services/crm/), read with the same readers
 * as config/env.ts. Kept here because env.ts is at its size limit; the
 * owner's list of these lives in docs/OWNER_ACTIONS.md and docs/DEPLOY.md
 * ("Webinar CRM sync").
 *
 * - HUBSPOT_CLIENT_ID / HUBSPOT_CLIENT_SECRET: a HubSpot public app (OAuth).
 *   Empty: HubSpot is "coming soon to Cue".
 * - SALESFORCE_CLIENT_ID / SALESFORCE_CLIENT_SECRET: a Salesforce connected
 *   app (OAuth web server flow with PKCE). Empty: coming soon.
 * - SALESFORCE_LOGIN_URL: https://login.salesforce.com (default) or
 *   https://test.salesforce.com for a sandbox.
 * - Mailchimp needs nothing from the server: each host pastes their own API
 *   key (Mailchimp's own advice for single-account integrations). Turn it off
 *   with CRM_MAILCHIMP=false.
 * - CRM_STUB: TEST ONLY. An in-process fake of the three CRMs answers instead
 *   of the network (services/crm/stub/). Never honoured in production.
 * - CRM_RETRY_SCALE: TEST ONLY. Multiplies the retry waits. Ignored in production.
 */

export interface CrmEnv {
  HUBSPOT_CLIENT_ID: string;
  HUBSPOT_CLIENT_SECRET: string;
  SALESFORCE_CLIENT_ID: string;
  SALESFORCE_CLIENT_SECRET: string;
  SALESFORCE_LOGIN_URL: string;
  CRM_MAILCHIMP: boolean;
  CRM_STUB: boolean;
  CRM_RETRY_SCALE: number;
}

const IS_PROD = env.NODE_ENV === 'production';

function scale(): number {
  const n = Number(optional('CRM_RETRY_SCALE', '1'));
  return !IS_PROD && Number.isFinite(n) && n > 0 && n <= 1 ? n : 1;
}

function loginUrl(): string {
  const v = optional('SALESFORCE_LOGIN_URL', 'https://login.salesforce.com').replace(/\/+$/, '');
  return v === 'https://test.salesforce.com' ? v : 'https://login.salesforce.com';
}

export const crmEnv: CrmEnv = {
  HUBSPOT_CLIENT_ID: optional('HUBSPOT_CLIENT_ID', ''),
  HUBSPOT_CLIENT_SECRET: optional('HUBSPOT_CLIENT_SECRET', ''),
  SALESFORCE_CLIENT_ID: optional('SALESFORCE_CLIENT_ID', ''),
  SALESFORCE_CLIENT_SECRET: optional('SALESFORCE_CLIENT_SECRET', ''),
  SALESFORCE_LOGIN_URL: loginUrl(),
  CRM_MAILCHIMP: bool('CRM_MAILCHIMP', true),
  CRM_STUB: !IS_PROD && bool('CRM_STUB', false),
  CRM_RETRY_SCALE: scale(),
};
