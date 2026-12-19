import { IS_PROD } from './mode';
import { bool } from '../envReaders';

/**
 * Single sign-on (adv-sso, services/sso/). One part of config/env.ts (the
 * DEPLOY.md table group of the same name). Every connection's own settings
 * (issuer, client id and secret) live on the workspace (models/Sso.ts), not
 * in the environment, so production needs nothing here.
 */
export interface SsoEnv {
  /** TEST ONLY: mounts an in-process fake OpenID provider at /api/dev/fake-oidc (services/sso/fake/) and lets a connection use its issuer. Never honoured in production. */
  SSO_FAKE_IDP: boolean;
  /** TEST ONLY: domain verification reads TXT records from an in-memory table (POST /api/dev/fake-dns) instead of DNS. Never honoured in production. */
  SSO_FAKE_DNS: boolean;
}

export const ssoEnv: SsoEnv = {
  SSO_FAKE_IDP: !IS_PROD && bool('SSO_FAKE_IDP', false),
  SSO_FAKE_DNS: !IS_PROD && bool('SSO_FAKE_DNS', false),
};
