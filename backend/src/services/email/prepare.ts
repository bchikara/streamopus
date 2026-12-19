import type { OutgoingEmail } from '../emailOutbox';
import { EMAIL_KINDS, type EmailKind } from './catalog';
import { mailHeaders } from './headers';
import { cleanSenderName } from '../../utils/whiteLabelRules';
import { blocks, type SuppressionLookup } from './suppression';
import { unsubscribeToken, type UnsubscribeScope } from './unsubscribeToken';

/**
 * Turns what a template made into the message that leaves (or lands in the
 * outbox): checks the suppression list, adds the kind's headers, the
 * one-click unsubscribe address for optional mail, and the Reply-To the kind
 * calls for. No env access: services/emailService.ts passes the settings, the
 * checks pass their own.
 */

export interface SendInput extends Omit<OutgoingEmail, 'kind' | 'headers' | 'messageId'> {
  kind: EmailKind;
  /** What the one-click unsubscribe turns off; needed for every optional kind. */
  unsubscribe?: UnsubscribeScope;
}

export interface PrepareDeps {
  lookup: SuppressionLookup;
  secret: string;
  /** The API's public address, where /api/email/unsubscribe lives. */
  apiBase: string;
  messageIdDomain: string;
  /** The support inbox, Reply-To of the support team's replies. */
  supportEmail: string;
}

export type Prepared = { blocked: true; reason: string } | { blocked: false; mail: OutgoingEmail };

export function unsubscribeUrlOf(deps: Pick<PrepareDeps, 'secret' | 'apiBase'>, scope: UnsubscribeScope): string {
  return `${deps.apiBase.replace(/\/+$/, '')}/api/email/unsubscribe/${unsubscribeToken(deps.secret, scope)}`;
}

function replyToFor(input: SendInput, deps: PrepareDeps): string | undefined {
  if (input.replyTo) return input.replyTo;
  return EMAIL_KINDS[input.kind].replyTo === 'support' && deps.supportEmail ? deps.supportEmail : undefined;
}

export async function prepareMail(input: SendInput, deps: PrepareDeps): Promise<Prepared> {
  const info = EMAIL_KINDS[input.kind];
  const hit = await deps.lookup(input.to);
  if (blocks(hit, info.required, input.kind)) return { blocked: true, reason: hit?.reason ?? 'suppressed' };
  const unsubscribeUrl = !info.required && input.unsubscribe ? unsubscribeUrlOf(deps, input.unsubscribe) : undefined;
  const { messageId, headers } = mailHeaders({ kind: input.kind, messageIdDomain: deps.messageIdDomain, unsubscribeUrl });
  const { to, subject, html, text, icalEvent, attachments, kind } = input;
  const fromName = cleanSenderName(input.fromName);
  const replyTo = replyToFor(input, deps);
  return {
    blocked: false,
    mail: {
      to, subject, html, ...(text ? { text } : {}), ...(replyTo ? { replyTo } : {}), ...(icalEvent ? { icalEvent } : {}),
      ...(attachments?.length ? { attachments } : {}), ...(fromName ? { fromName } : {}), kind, headers, messageId,
    },
  };
}
