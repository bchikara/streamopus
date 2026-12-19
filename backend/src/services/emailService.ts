import nodemailer from 'nodemailer';
import { assertWritable } from '../startup/readOnlyGuard';
import { logger } from '../utils/logger';
import { env } from '../config/env';
import { isReservedTestAddress, writeOutbox } from './emailOutbox';
import { prepareMail, type PrepareDeps, type SendInput } from './email/prepare';
import { lookupSuppression } from './email/suppression';
import { apiBase, messageIdDomain, senderAddress } from './email/links';

export { senderAddress };
export type { SendInput };

/** Thrown when the address is on the suppression list for this kind of mail. */
export class EmailSuppressedError extends Error {
  constructor(public readonly reason: string) {
    super('Address is on the suppression list');
    this.name = 'EmailSuppressedError';
  }
}

/**
 * The SMTP connection. EMAIL_SMTP_HOST picks a real provider (Postmark, SES,
 * Resend, Mailgun all speak SMTP); without it, Gmail with an app password,
 * which is fine for trying things out and not for production (docs/EMAILS.md).
 */
function createTransporter() {
  const auth = { user: env.EMAIL_USER, pass: env.EMAIL_APP_PASSWORD };
  if (env.EMAIL_SMTP_HOST) {
    return nodemailer.createTransport({ host: env.EMAIL_SMTP_HOST, port: env.EMAIL_SMTP_PORT, secure: env.EMAIL_SMTP_PORT === 465, auth });
  }
  return nodemailer.createTransport({ service: 'gmail', auth });
}

export const sendDeps = (): PrepareDeps => ({
  lookup: lookupSuppression,
  secret: env.JWT_SECRET,
  apiBase: apiBase(),
  messageIdDomain: messageIdDomain(),
  supportEmail: env.SUPPORT_EMAIL,
});

/**
 * Every email goes through here. The kind (services/email/catalog.ts) sets
 * the headers and whether the suppression list may stop it. EMAIL_MODE=outbox
 * writes it to the local outbox (services/emailOutbox.ts) and sends nothing.
 * In sending mode an address on a reserved test domain (example.test,
 * *.invalid) is refused before SMTP, so a test that forgot the outbox still
 * cannot mail anyone.
 */
export const sendEmail = async (input: SendInput): Promise<{ success: true; messageId: string }> => {
  assertWritable('email send');
  const prepared = await prepareMail(input, sendDeps());
  if (prepared.blocked) {
    logger.info('Email not sent: address suppressed', { kind: input.kind, reason: prepared.reason });
    throw new EmailSuppressedError(prepared.reason);
  }
  const mail = prepared.mail;
  if (env.EMAIL_MODE === 'outbox') {
    const saved = writeOutbox(env.EMAIL_OUTBOX_DIR, mail);
    logger.debug('Email written to the outbox', { id: saved.id, kind: input.kind });
    return { success: true, messageId: saved.id };
  }
  if (isReservedTestAddress(mail.to)) {
    logger.warn('Refused to email a reserved test address (set EMAIL_MODE=outbox for tests)');
    throw new Error('Failed to send email');
  }
  try {
    const info = await createTransporter().sendMail({
      from: mail.fromName ? { name: mail.fromName, address: senderAddress() } : senderAddress(),
      to: mail.to,
      subject: mail.subject,
      html: mail.html,
      messageId: mail.messageId,
      headers: mail.headers,
      ...(mail.text ? { text: mail.text } : {}),
      ...(mail.replyTo ? { replyTo: mail.replyTo } : {}),
      ...(mail.icalEvent ? { icalEvent: mail.icalEvent } : {}),
      ...(mail.attachments?.length ? { attachments: mail.attachments } : {}),
    });
    logger.debug('Email sent', { messageId: info.messageId, kind: input.kind });
    return { success: true, messageId: info.messageId };
  } catch (error) {
    logger.error('Email send error:', error as Error);
    throw new Error('Failed to send email');
  }
};
