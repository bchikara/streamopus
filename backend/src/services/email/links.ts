import { env } from '../../config/env';
import { domainOf } from './headers';

/** Addresses and settings the emails need, read from config in one place. */

/** The first FRONTEND_URL (it may list several origins), without a trailing slash. */
export const appBase = (): string => env.FRONTEND_URL.split(',')[0].trim().replace(/\/+$/, '');

export const appUrl = (path: string): string => `${appBase()}${path.startsWith('/') ? path : `/${path}`}`;

/** Where the person turns notification emails on and off. */
export const preferencesUrl = (): string => appUrl('/dashboard/settings?s=notifications');

/** The API's public address (unsubscribe endpoint, support thread links). */
export const apiBase = (): string =>
  (env.PUBLIC_API_URL || env.SUPPORT_API_URL || `${env.USE_HTTPS ? 'https' : 'http'}://localhost:${env.PORT}`).replace(/\/+$/, '');

/** The From address: EMAIL_FROM, else the SMTP account, else a local placeholder. */
export const senderAddress = (): string => env.EMAIL_FROM || env.EMAIL_USER || 'no-reply@cue.local';

export const messageIdDomain = (): string => domainOf(env.EMAIL_MESSAGE_ID_DOMAIN || senderAddress());
