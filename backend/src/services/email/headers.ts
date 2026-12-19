import { randomBytes } from 'crypto';
import { EMAIL_KINDS, type EmailKind } from './catalog';

/**
 * The headers every Cue email carries, decided by its kind (catalog.ts):
 *  - Message-ID on our own domain (config EMAIL_MESSAGE_ID_DOMAIN), so the
 *    provider's host name never leaks into threading and DMARC alignment holds.
 *  - Auto-Submitted: auto-generated (RFC 3834) plus X-Auto-Response-Suppress
 *    on automated mail, so out-of-office replies do not loop back.
 *  - List-Unsubscribe with List-Unsubscribe-Post: List-Unsubscribe=One-Click
 *    (RFC 8058) on optional mail only; Gmail and Yahoo show it as the
 *    "Unsubscribe" button and require it from bulk senders.
 *  - X-Cue-Kind: which template it was (for provider tags and the outbox).
 * Pure: the domain, the unsubscribe address and the random part come in.
 */

export interface HeaderInput {
  kind: EmailKind;
  messageIdDomain: string;
  /** Required for optional kinds; ignored for required ones. */
  unsubscribeUrl?: string;
  now?: number;
  random?: string;
}

export interface MailHeaders { messageId: string; headers: Record<string, string> }

/** A domain fit for a Message-ID: the part after @ of an address, or a bare host. */
export function domainOf(v: string): string {
  const host = (v.includes('@') ? v.split('@').pop() ?? '' : v).trim().toLowerCase().replace(/[>\s]/g, '');
  return /^[a-z0-9.-]+\.[a-z]{2,}$|^[a-z0-9-]+\.local$/.test(host) ? host : 'cue.local';
}

export function mailHeaders(o: HeaderInput): MailHeaders {
  const info = EMAIL_KINDS[o.kind];
  const id = `${(o.now ?? Date.now()).toString(36)}.${o.random ?? randomBytes(8).toString('hex')}`;
  const messageId = `<${id}@${domainOf(o.messageIdDomain)}>`;
  const headers: Record<string, string> = { 'X-Cue-Kind': o.kind };
  if (info.automated) {
    headers['Auto-Submitted'] = 'auto-generated';
    headers['X-Auto-Response-Suppress'] = 'OOF, AutoReply';
  }
  if (!info.required && o.unsubscribeUrl && /^https?:\/\//.test(o.unsubscribeUrl)) {
    headers['List-Unsubscribe'] = `<${o.unsubscribeUrl}>`;
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }
  return { messageId, headers };
}
