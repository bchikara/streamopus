import { optional } from '../envReaders';

/**
 * Custom domains and white label (adv-cdn-custom, adv-white-label;
 * services/customDomains/). One part of config/env.ts (the DEPLOY.md table
 * group of the same name). Off until CUSTOM_DOMAIN_TARGET is set: then a
 * request whose Host is not one of Cue's own is served only when it is a
 * verified workspace domain (docs/OWNER_ACTIONS.md 2.22).
 */
export interface DomainsEnv {
  /** The hostname workspaces point their domain at with a CNAME (domains.cue.example); empty = custom domains are not set up here and every Host is served as before. */
  CUSTOM_DOMAIN_TARGET: string;
  /** Extra hostnames that are Cue's own besides FRONTEND_URL, PUBLIC_API_URL, PACK_CONTENT_ORIGIN and COOKIE_DOMAIN's subdomains (comma-separated); once custom domains are on, a Host not listed and not verified is refused. */
  APP_HOSTS: string;
}

export const domainsEnv: DomainsEnv = {
  CUSTOM_DOMAIN_TARGET: optional('CUSTOM_DOMAIN_TARGET', '').trim().toLowerCase().replace(/\.$/, ''),
  APP_HOSTS: optional('APP_HOSTS', ''),
};
