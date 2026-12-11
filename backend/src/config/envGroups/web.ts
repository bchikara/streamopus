import { IS_PROD } from './mode';
import { cookieDomain, num, optional } from '../envReaders';
import { packOrigin } from '../../utils/packOrigin';

/** Web app address, sign-in cookie, show pack origin. One part of config/env.ts (the DEPLOY.md table group of the same name). */
export interface WebEnv {
  /** The web app origin, exactly (https://app.example.com): CORS, socket origin check, links in emails. */
  FRONTEND_URL: string;
  /** Parent domain the sign-in cookie is shared on when the app and API are sibling hosts (.cue.example for app. and api.); empty = API host only. Must contain FRONTEND_URL and PUBLIC_API_URL. */
  COOKIE_DOMAIN: string;
  /** Show pack content origin (docs/THEME_PACKS.md 5): imported pack files are served only from here, on a registrable domain of its own (cuepack-usercontent.net), never a subdomain of the app. Production: https and not the app's domain (refused at start-up). Dev: http://127.0.0.1:<PACK_CONTENT_PORT>, a different site from localhost. */
  PACK_CONTENT_ORIGIN: string;
  /** Port this process serves the pack origin on (services/packs/origin.ts); 0 = not here (production runs dist/packOrigin.js on its own host). */
  PACK_CONTENT_PORT: number;
  /** Extra origins allowed to frame pack content (space-separated), besides FRONTEND_URL: the address the stream renderer opens, when it differs. */
  PACK_FRAME_ANCESTORS: string;
}

export const webEnv: WebEnv = {
  FRONTEND_URL: optional('FRONTEND_URL', 'http://localhost:3000'),
  COOKIE_DOMAIN: cookieDomain(optional('COOKIE_DOMAIN', ''), IS_PROD),
  PACK_CONTENT_ORIGIN: packOrigin(optional('PACK_CONTENT_ORIGIN', IS_PROD ? '' : 'http://127.0.0.1:5090'), optional('FRONTEND_URL', 'http://localhost:3000'), IS_PROD),
  PACK_CONTENT_PORT: Math.max(0, Math.floor(num('PACK_CONTENT_PORT', 0))),
  PACK_FRAME_ANCESTORS: optional('PACK_FRAME_ANCESTORS', ''),
};
