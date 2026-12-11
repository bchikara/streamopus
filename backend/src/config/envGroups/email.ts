import { IS_PROD, NODE_ENV } from './mode';
import path from 'path';
import { emailMode, num, optional, required, type EmailMode } from '../envReaders';

/** Email and support. One part of config/env.ts (the DEPLOY.md table group of the same name). */
export interface EmailEnv {
  /** SMTP user (with EMAIL_SMTP_HOST; empty host = Gmail). */
  EMAIL_USER: string;
  /** SMTP password or provider token. */
  EMAIL_APP_PASSWORD: string;
  /** From address (on the domain with SPF/DKIM). */
  EMAIL_FROM: string;
  /** 'send' mails through SMTP; 'outbox' writes each message as a JSON file to EMAIL_OUTBOX_DIR and sends nothing (dev, checks, e2e). */
  EMAIL_MODE: EmailMode;
  /** Outbox mode only: where emails are written instead of sent. */
  EMAIL_OUTBOX_DIR: string;
  /** SMTP host of the sending provider (Postmark, SES, Resend...). Empty: Gmail with EMAIL_USER / EMAIL_APP_PASSWORD (dev only; docs/EMAILS.md). */
  EMAIL_SMTP_HOST: string;
  /** SMTP port (587 STARTTLS). */
  EMAIL_SMTP_PORT: number;
  /** Domain after the @ in every Message-ID (your sending domain). Empty: the From address's domain. */
  EMAIL_MESSAGE_ID_DOMAIN: string;
  /** Shared secret the provider's bounce/complaint webhook sends as X-Email-Webhook-Key. Empty turns the webhook off. */
  EMAIL_WEBHOOK_SECRET: string;
  /** Where the public contact form delivers. Empty disables the form (it answers 503). */
  CONTACT_INBOX: string;
  /** Where support chat messages are emailed (services/support/). Empty: logged only. */
  SUPPORT_EMAIL: string;
  /** Shared secret for the team's reply route (/api/support/internal). Empty turns that route off. */
  SUPPORT_REPLY_KEY: string;
  /** The API's public address, for the thread link in the team's email. Empty: this server on localhost. */
  SUPPORT_API_URL: string;
  /** Comma-separated user ids of the Cue support team (staff inbox at /support/inbox). ADMIN_USER_ID is always staff. Empty: inbox off. */
  SUPPORT_STAFF_IDS: string;
  /** Hours the person is promised a first reply in (shown in support chat; SLA chips in the inbox). */
  SUPPORT_REPLY_HOURS: number;
  /** Optional help-desk webhook (Plain, Front, Help Scout via Zapier...): new threads and messages are POSTed here as JSON. Empty: off. */
  SUPPORT_HELPDESK_WEBHOOK_URL: string;
  /** Signs the help-desk webhook body (X-Cue-Signature: sha256=<hmac>). Required for the webhook to send. */
  SUPPORT_HELPDESK_SECRET: string;
  /** Inbound mail: replies by email land in the thread. Address like reply@inbound.example.com (plus-addressed per thread). Empty: off. */
  SUPPORT_INBOUND_ADDRESS: string;
  /** Shared secret for POST /api/support/inbound (X-Support-Inbound-Key or HTTP Basic password) and for signing reply addresses. */
  SUPPORT_INBOUND_SECRET: string;
  /** Encrypts saved stream keys (Setups). Required in production; dev falls back to JWT_SECRET. */
  STREAM_KEY_SECRET: string;
}

export const emailEnv: EmailEnv = {
  EMAIL_USER: optional('EMAIL_USER', ''),
  EMAIL_APP_PASSWORD: optional('EMAIL_APP_PASSWORD', ''),
  // Empty: EMAIL_USER, then a local placeholder (services/emailService.ts senderAddress).
  EMAIL_FROM: optional('EMAIL_FROM', ''),
  EMAIL_MODE: emailMode(NODE_ENV),
  // backend/.outbox, wherever the server is started from (this file is src|dist/config/envGroups/).
  // __dirname is missing when a check bundles this file as an ES module, which runs from backend/.
  EMAIL_OUTBOX_DIR: path.resolve(optional('EMAIL_OUTBOX_DIR', '') || (typeof __dirname === 'string' ? path.join(__dirname, '..', '..', '..', '.outbox') : '.outbox')),
  EMAIL_SMTP_HOST: optional('EMAIL_SMTP_HOST', ''),
  EMAIL_SMTP_PORT: num('EMAIL_SMTP_PORT', 587),
  EMAIL_MESSAGE_ID_DOMAIN: optional('EMAIL_MESSAGE_ID_DOMAIN', ''),
  EMAIL_WEBHOOK_SECRET: optional('EMAIL_WEBHOOK_SECRET', ''),
  CONTACT_INBOX: optional('CONTACT_INBOX', ''),
  SUPPORT_EMAIL: optional('SUPPORT_EMAIL', ''),
  SUPPORT_REPLY_KEY: optional('SUPPORT_REPLY_KEY', ''),
  SUPPORT_API_URL: optional('SUPPORT_API_URL', ''),
  SUPPORT_STAFF_IDS: optional('SUPPORT_STAFF_IDS', ''),
  SUPPORT_REPLY_HOURS: num('SUPPORT_REPLY_HOURS', 24),
  SUPPORT_HELPDESK_WEBHOOK_URL: optional('SUPPORT_HELPDESK_WEBHOOK_URL', ''),
  SUPPORT_HELPDESK_SECRET: optional('SUPPORT_HELPDESK_SECRET', ''),
  SUPPORT_INBOUND_ADDRESS: optional('SUPPORT_INBOUND_ADDRESS', ''),
  SUPPORT_INBOUND_SECRET: optional('SUPPORT_INBOUND_SECRET', ''),
  STREAM_KEY_SECRET: IS_PROD ? required('STREAM_KEY_SECRET') : optional('STREAM_KEY_SECRET', ''),
};
