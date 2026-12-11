import { env } from '../env';
import { bool } from '../envReaders';

/**
 * Settings for workspace single sign-on (adv-sso, services/sso/), read with
 * the same readers as config/env.ts. A group of its own because env.ts is at
 * its size limit (config/envGroups/ holds such groups; config/crmEnv.ts is
 * the older one). Every connection's own settings (issuer, client id and
 * secret) live on the workspace (models/Sso.ts), not in the environment, so
 * production needs nothing here.
 *
 * - SSO_FAKE_IDP: TEST ONLY. Mounts an in-process fake OpenID provider at
 *   /api/dev/fake-oidc (services/sso/fake/) and lets a connection use its
 *   issuer. Never honoured in production, whatever it is set to.
 * - SSO_FAKE_DNS: TEST ONLY. Domain verification reads TXT records from an
 *   in-memory table (POST /api/dev/fake-dns) instead of DNS. Never honoured
 *   in production.
 */

export interface SsoEnv {
  SSO_FAKE_IDP: boolean;
  SSO_FAKE_DNS: boolean;
}

const IS_PROD = env.NODE_ENV === 'production';

export const ssoEnv: SsoEnv = {
  SSO_FAKE_IDP: !IS_PROD && bool('SSO_FAKE_IDP', false),
  SSO_FAKE_DNS: !IS_PROD && bool('SSO_FAKE_DNS', false),
};
