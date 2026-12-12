import { adminEnv, type AdminEnv } from './envGroups/admin';
import { aiEnv, type AiEnv } from './envGroups/ai';
import { coreEnv, type CoreEnv } from './envGroups/core';
import { domainsEnv, type DomainsEnv } from './envGroups/domains';
import { emailEnv, type EmailEnv } from './envGroups/email';
import { mediaEnv, type MediaEnv } from './envGroups/media';
import { signInEnv, type SignInEnv } from './envGroups/signIn';
import { socialEnv, type SocialEnv } from './envGroups/social';
import { ssoEnv, type SsoEnv } from './envGroups/sso';
import { storageEnv, type StorageEnv } from './envGroups/storage';
import { tokensEnv, type TokensEnv } from './envGroups/tokens';
import { webEnv, type WebEnv } from './envGroups/web';
export type { ProcessRole } from './envReaders';

/**
 * Every server setting, read once at start-up from the environment (and
 * backend/.env). Callers import `env` from here only. The settings live in
 * one module per area under config/envGroups/ (a doc comment per variable);
 * a new setting goes in its area's interface and value object, then
 * `node scripts/deploy/env-doc.mjs --write`. The spread order below is the
 * order of the generated table in docs/DEPLOY.md (env-doc.mjs reads it).
 * A required variable throws here, at start-up (config/envReaders.ts).
 */
export type Env = CoreEnv & TokensEnv & WebEnv & StorageEnv & MediaEnv & EmailEnv & SocialEnv & SignInEnv & SsoEnv & DomainsEnv & AiEnv & AdminEnv;

export const env: Env = {
  ...coreEnv,
  ...tokensEnv,
  ...webEnv,
  ...storageEnv,
  ...mediaEnv,
  ...emailEnv,
  ...socialEnv,
  ...signInEnv,
  ...ssoEnv,
  ...domainsEnv,
  ...aiEnv,
  ...adminEnv,
};
