import { env } from '../../config/env';
import { crmEnv } from '../../config/crmEnv';
import { comingSoon } from '../../utils/comingSoon';
import { CRM_VENDORS, VENDOR_AUTH, VENDOR_NAME, type CrmVendor } from '../../utils/crmRules';
import { hubspot } from './hubspotApi';
import { mailchimp } from './mailchimpApi';
import { salesforce } from './salesforceApi';
import type { CrmAdapter, CrmCreds } from './types';

/**
 * Which CRMs this Cue can connect to. HubSpot and Salesforce need the owner's
 * OAuth apps (config/crmEnv.ts); without them they are "coming soon to Cue"
 * (connect answers 503 code 'not-set-up'). Mailchimp needs nothing from the
 * server (each host pastes their key) unless CRM_MAILCHIMP=false.
 * TEST ONLY (CRM_STUB, never in production): a vendor with no app gets stub
 * credentials and every call goes to the in-process fake (stub/fakeCrm.ts).
 */

export const ADAPTERS: Record<CrmVendor, CrmAdapter> = { hubspot, salesforce, mailchimp };

export type VendorState = 'ready' | 'not-set-up';

export interface CrmConfig {
  creds: Record<CrmVendor, CrmCreds>;
  mailchimp: boolean;
  stub: boolean;
  loginUrl: string;
  publicApiUrl: string;
  frontendUrl: string;
}

const STUB_CREDS: CrmCreds = { clientId: 'stub-client', clientSecret: 'stub-secret' };

function credsOr(clientId: string, clientSecret: string): CrmCreds {
  return crmEnv.CRM_STUB && !clientId ? STUB_CREDS : { clientId, clientSecret };
}

export function crmConfig(): CrmConfig {
  return {
    creds: {
      hubspot: credsOr(crmEnv.HUBSPOT_CLIENT_ID, crmEnv.HUBSPOT_CLIENT_SECRET),
      salesforce: credsOr(crmEnv.SALESFORCE_CLIENT_ID, crmEnv.SALESFORCE_CLIENT_SECRET),
      mailchimp: { clientId: '', clientSecret: '' },
    },
    mailchimp: crmEnv.CRM_MAILCHIMP,
    stub: crmEnv.CRM_STUB,
    loginUrl: crmEnv.SALESFORCE_LOGIN_URL,
    publicApiUrl: env.PUBLIC_API_URL.replace(/\/+$/, ''),
    frontendUrl: (env.FRONTEND_URL.split(',')[0] ?? '').trim().replace(/\/+$/, ''),
  };
}

export function vendorState(cfg: CrmConfig, vendor: CrmVendor): VendorState {
  if (VENDOR_AUTH[vendor] === 'api-key') return cfg.mailchimp ? 'ready' : 'not-set-up';
  const c = cfg.creds[vendor];
  return c.clientId && c.clientSecret ? 'ready' : 'not-set-up';
}

/** Creator-facing: the owner has not registered this CRM's app yet (env names go to the start-up log and docs only). */
export const notSetUpMessage = (vendor: CrmVendor): string => comingSoon(`${VENDOR_NAME[vendor]} sync`);

export function redirectUri(cfg: CrmConfig, vendor: CrmVendor, requestBase: string): string {
  return `${cfg.publicApiUrl || requestBase.replace(/\/+$/, '')}/api/crm/oauth/${vendor}/callback`;
}

/** One start-up line naming what is missing, for the operator (never shown to creators). */
export function crmSetupLines(cfg: CrmConfig = crmConfig()): string[] {
  const missing: string[] = [];
  if (vendorState(cfg, 'hubspot') !== 'ready') missing.push('HubSpot (HUBSPOT_CLIENT_ID/SECRET)');
  if (vendorState(cfg, 'salesforce') !== 'ready') missing.push('Salesforce (SALESFORCE_CLIENT_ID/SECRET)');
  if (!cfg.mailchimp) missing.push('Mailchimp (CRM_MAILCHIMP=false)');
  return CRM_VENDORS.length && missing.length ? [`Webinar CRM sync not set up for: ${missing.join(', ')}`] : [];
}
