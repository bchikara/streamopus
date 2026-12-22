/**
 * An activity entry in plain words ("Ana renamed the take Intro"), for the
 * Activity page and a show's History. Pure; mirrors the actions in backend
 * utils/activityRules.ts. An action this list does not know reads as
 * "changed <name>", so a newer server never breaks the page.
 */

const VERB: Record<string, string> = {
  'show.created': 'created the show', 'show.renamed': 'renamed the show to', 'show.deleted': 'put in the Trash the show', 'show.restored': 'restored the show', 'show.purged': 'permanently deleted the show',
  'session.deleted': 'put in the Trash the session', 'session.restored': 'restored the session', 'session.purged': 'permanently deleted the session',
  'post.deleted': 'put in the Trash', 'post.restored': 'restored', 'post.purged': 'permanently deleted',
  'meeting.deleted': 'put in the Trash the meeting', 'meeting.restored': 'restored the meeting', 'meeting.purged': 'permanently deleted the meeting',
  'take.created': 'added the take', 'take.renamed': 'renamed a take to', 'take.deleted': 'put in the Trash the take', 'take.restored': 'restored the take', 'take.purged': 'permanently deleted the take',
  'edit.created': 'started the edit', 'edit.renamed': 'renamed an edit to', 'edit.saved': 'edited', 'edit.deleted': 'put in the Trash the edit', 'edit.restored': 'restored the edit', 'edit.purged': 'permanently deleted the edit',
  'export.created': 'exported', 'export.downloaded': 'downloaded the export of', 'export.deleted': 'deleted an export of',
  'review_link.created': 'made a review link for', 'review_link.revoked': 'turned off a review link',
  'comment.resolved': 'resolved a comment on', 'comment.reopened': 'reopened a comment on',
  'member.invited': 'invited', 'member.joined': 'joined the workspace', 'member.removed': 'removed', 'member.left': 'left the workspace',
  'member.role_changed': 'changed the role of', 'member.owner_changed': 'made the owner:', 'workspace.settings': 'changed team rules',
  'setup.created': 'created the setup', 'setup.changed': 'changed the setup', 'setup.deleted': 'deleted the setup', 'template.shared': 'shared the template', 'template.removed': 'removed the shared template',
  'live.started': 'went live in', 'live.ended': 'ended the stream in', 'live.chat_deleted': 'deleted a chat message in', 'live.tts_spoken': 'spoke a line on stream in',
  'approval.requested': 'asked for approval on', 'approval.approved': 'approved', 'approval.changes_requested': 'asked for changes on',
  'approval.withdrawn': 'withdrew the approval request on', 'approval.reopened': 'reopened the approved',
  'api_key.created': 'made the API key', 'api_key.revoked': 'revoked the API key', 'api_key.rolled': 'rolled the API key',
  'webhook.created': 'added the webhook endpoint', 'webhook.deleted': 'removed the webhook endpoint',
  'webhook.secret_rolled': 'rolled the signing secret of', 'webhook.disabled': 'turned off the webhook endpoint',
  'pack.imported': 'imported the show pack', 'pack.version_added': 'added a new version of the show pack', 'pack.disabled': 'turned off the show pack',
  'account.signed_in': 'signed in', 'account.sign_in_refused': 'was refused sign-in',
  'two_step.enabled': 'turned on two-step sign-in', 'two_step.disabled': 'changed two-step sign-in', 'two_step.recovery_codes': 'used or renewed recovery codes', 'two_step.reset': 'had two-step sign-in reset',
  'sso.configured': 'changed the single sign-on connection', 'sso.tested': 'tested single sign-on', 'sso.enabled': 'turned on single sign-on', 'sso.disabled': 'turned off single sign-on',
  'sso.domain_added': 'added the domain', 'sso.domain_verified': 'verified the domain', 'sso.domain_unverified': 'stopped trusting the domain (its DNS record is gone)', 'sso.domain_removed': 'removed the domain', 'sso.required': 'required single sign-on for', 'sso.not_required': 'stopped requiring single sign-on for',
  'scim.token_created': 'made the SCIM token', 'scim.token_rotated': 'rotated the SCIM token', 'scim.token_revoked': 'revoked the SCIM token',
  'scim.user_created': 'provisioned', 'scim.user_updated': 'updated', 'scim.user_deactivated': 'deactivated', 'scim.user_reactivated': 'reactivated',
  'scim.user_deleted': 'deprovisioned', 'scim.role_changed': 'changed the role of',
  'audit.exported': 'downloaded the audit log',
  'connection.added': 'connected', 'connection.removed': 'disconnected',
  'billing.checkout': 'started a plan change', 'billing.cancelled': 'cancelled the plan', 'billing.reactivated': 'kept the plan', 'billing.portal': 'opened billing',
  'brand_kit.created': 'made the brand kit', 'brand_kit.changed': 'changed the brand kit', 'brand_kit.deleted': 'deleted the brand kit',
  'content_export.requested': 'asked for a download of all content',
  'white_label.on': 'turned on white label for', 'white_label.off': 'turned off white label for', 'white_label.changed': 'changed white label for',
  'domain.added': 'added the custom domain', 'domain.verified': 'verified the custom domain', 'domain.unverified': 'stopped serving the custom domain (its DNS records are gone)', 'domain.removed': 'removed the custom domain',
  'publishing.settings': 'changed publishing settings for', 'autopilot.on': 'turned on autopilot for', 'autopilot.off': 'turned off autopilot for',
  'guest.added': 'shared with a guest the show', 'guest.changed': 'changed a guest on the show', 'guest.removed': 'removed a guest from the show',
  'access.requested': 'asked for access to', 'access.approved': 'let someone into', 'access.denied': 'turned down a request for',
  'agent.tool_called': 'had Ask Cue do', 'agent.action_approved': 'approved what Ask Cue prepared:', 'agent.action_declined': 'declined what Ask Cue prepared:',
  'pack.enabled': 'turned on the show pack', 'pack.deleted': 'removed the show pack', 'pack.setup_updated': 'updated a setup to the latest version of', 'pack.exported': 'exported the show pack', 'pack.built': 'made the show pack',
};

/** Actions whose target is the person themselves: no name after the verb. */
const NO_TARGET = new Set(['member.joined', 'member.left', 'workspace.settings', 'review_link.revoked', 'account.signed_in', 'account.sign_in_refused', 'two_step.enabled', 'two_step.disabled', 'two_step.recovery_codes', 'two_step.reset', 'sso.configured', 'sso.tested', 'sso.enabled', 'sso.disabled', 'scim.token_created', 'scim.token_rotated', 'scim.token_revoked', 'audit.exported', 'billing.checkout', 'billing.cancelled', 'billing.reactivated', 'billing.portal', 'content_export.requested']);

export interface EntryLike { action: string; actor: { name: string }; target: { name: string }; detail?: string; count: number }

/** "Ana edited Intro cut" and, for a folded run of saves, " (12 saves)". */
export function sentenceOf(e: EntryLike): string {
  const verb = VERB[e.action] ?? 'changed';
  const target = NO_TARGET.has(e.action) || !e.target.name ? '' : ` ${e.target.name}`;
  const runs = e.count > 1 ? ` (${e.count} ${e.action === 'export.downloaded' ? 'downloads' : 'saves'})` : '';
  return `${e.actor.name} ${verb}${target}${runs}`;
}

/** The detail line under it, when there is one. */
export const detailOf = (e: EntryLike): string => e.detail ?? '';

/** The day heading an entry falls under: Today, Yesterday, or the date. */
export function dayOf(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const key = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (key(d) === key(now)) return 'Today';
  if (key(d) === key(yesterday)) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

/** The time of an entry; a folded run shows its span ("10:02 to 10:40"). */
export function timeOf(e: { at: string; lastAt: string; count: number }): string {
  const t = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return e.count > 1 && e.lastAt !== e.at ? `${t(e.at)} to ${t(e.lastAt)}` : t(e.at);
}

/** Entries grouped under their day, keeping the order. */
export function byDay<T extends { at: string }>(entries: T[], now = new Date()): Array<{ day: string; entries: T[] }> {
  const out: Array<{ day: string; entries: T[] }> = [];
  for (const e of entries) {
    const day = dayOf(e.at, now);
    const last = out[out.length - 1];
    if (last && last.day === day) last.entries.push(e); else out.push({ day, entries: [e] });
  }
  return out;
}
