// Standalone check for the email system (services/email/, docs/EMAILS.md).
//
//   run (from backend/):  npx tsx src/services/email/__checks__/emails.check.ts
//
// Every email kind renders HTML and plain text in the shared layout, escapes a
// hostile string in every place a person can type, has a clean subject and no
// images or tracking; headers follow the kind (List-Unsubscribe only on
// optional mail, Auto-Submitted on automated mail, Message-ID on the configured
// domain, Reply-To for support); the suppression list blocks the right mail;
// unsubscribe tokens round-trip and refuse tampering; docs/EMAILS.md lists
// every kind. Needs nothing running and sends nothing.

import fs from 'fs';
import path from 'path';
import { ALL_EMAIL_KINDS, EMAIL_KINDS, notificationOf, type EmailKind } from '../catalog';
import { cleanSubject } from '../layout';
import { domainOf, mailHeaders } from '../headers';
import { prepareMail, type PrepareDeps } from '../prepare';
import { DEFAULT_SAMPLE, sampleEmail } from '../samples';
import { blocks, parseProviderEvent, reasonFor, type SuppressionHit } from '../suppression';
import { readUnsubscribeToken, unsubscribeToken } from '../unsubscribeToken';
import { NOTIFICATION_KINDS } from '../../../models/Notification';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 300)}` : ''}\n`); }
}

const XSS = '<script>alert(1)</script>';
const EMOJI = /\p{Extended_Pictographic}/u;

function checkRender(kind: EmailKind): void {
  const m = sampleEmail(kind);
  check(m.subject.length > 3 && m.html.startsWith('<!doctype html>') && m.text.length > 20, `${kind}: renders subject, html and text`);
  check(/^[A-Z0-9]/.test(m.subject) && !EMOJI.test(m.subject) && !/\b[A-Z]{4,}\b/.test(m.subject.replace(/CUE-[A-Z0-9-]+|PDF/g, '')), `${kind}: subject in sentence case, no emoji, no capitals shouting`, m.subject);
  check(m.html.includes('>Cue</b>') && m.html.includes('#F6F7F8') && m.html.includes('box-shadow:0 4px 0 0 #000000'), `${kind}: shared tape layout with the Cue wordmark`);
  check(!/<img\b|\bsrc=|url\(|<script\b|<link\b|@import/i.test(m.html), `${kind}: no images, remote resources or scripts (no tracking pixels)`);
  check(!/color:#C7F000/i.test(m.html), `${kind}: lime only as a fill, never as text`);
  check(/You got this|Sent by Cue/.test(m.html) && /You got this|Sent by Cue/.test(m.text), `${kind}: footer says why in html and text`);
  const info = EMAIL_KINDS[kind];
  if (!info.required || info.unsubscribe === 'registrant') {
    check(/Stop |Manage email preferences/.test(m.html) && /Stop |Manage email preferences/.test(m.text), `${kind}: footer has the way to turn it off`);
  }
  const bad = sampleEmail(kind, { who: XSS, title: XSS, note: XSS });
  // email_change_taken and review_reply_confirm carry no person-provided text (the confirmation must say nothing about the work).
  check(!bad.html.includes('<script>') && (kind === 'email_change_taken' || kind === 'review_reply_confirm' || bad.html.includes('&lt;script&gt;')), `${kind}: person-provided text is escaped`);
  check(!bad.html.includes('<title><script') && !/href="javascript:/i.test(bad.html), `${kind}: no markup in the title, no script links`);
}

for (const kind of ALL_EMAIL_KINDS) checkRender(kind);
check(ALL_EMAIL_KINDS.length >= 35, 'catalog has every kind', ALL_EMAIL_KINDS.length);
check(NOTIFICATION_KINDS.every((k) => ALL_EMAIL_KINDS.includes(`notify_${k}`)), 'every notification kind has an email kind');
check(ALL_EMAIL_KINDS.filter((k) => notificationOf(k)).every((k) => !EMAIL_KINDS[k].required && EMAIL_KINDS[k].unsubscribe === 'notification'), 'notification emails are optional, mapped to preferences');

// Subjects.
check(cleanSubject('Hello \u{1F389} there\n') === 'Hello there', 'emoji and line breaks are stripped from subjects', cleanSubject('Hello \u{1F389} there\n'));
check(cleanSubject('x'.repeat(200)).length === 150, 'long subjects are cut');

// Headers.
const UNSUB = 'https://api.cue.example/api/email/unsubscribe/t';
for (const kind of ALL_EMAIL_KINDS) {
  const info = EMAIL_KINDS[kind];
  const h = mailHeaders({ kind, messageIdDomain: 'mail.cue.example', unsubscribeUrl: UNSUB, now: 1, random: 'r' }).headers;
  if (info.required) check(!h['List-Unsubscribe'] && !h['List-Unsubscribe-Post'], `${kind}: required mail has no List-Unsubscribe`);
  else check(h['List-Unsubscribe'] === `<${UNSUB}>` && h['List-Unsubscribe-Post'] === 'List-Unsubscribe=One-Click', `${kind}: optional mail has one-click unsubscribe`, h);
  check(Boolean(h['Auto-Submitted']) === info.automated, `${kind}: Auto-Submitted only on automated mail`);
  check(h['X-Cue-Kind'] === kind, `${kind}: carries its kind`);
}
const mid = mailHeaders({ kind: 'verify_email', messageIdDomain: 'mail.cue.example', now: 36, random: 'abc' }).messageId;
check(mid === '<10.abc@mail.cue.example>', 'Message-ID on the configured domain', mid);
check(domainOf('Cue <hello@cue.example>') === 'cue.example' && domainOf('not a domain') === 'cue.local', 'Message-ID domain from an address, placeholder when unusable');
check(!mailHeaders({ kind: 'notify_export_ready', messageIdDomain: 'x.example', unsubscribeUrl: 'javascript:alert(1)' }).headers['List-Unsubscribe'], 'only web addresses become List-Unsubscribe');

// Unsubscribe tokens.
const SECRET = 'check-secret';
const uid = '6650f0c2a1b2c3d4e5f60718';
const tok = unsubscribeToken(SECRET, { t: 'notification', userId: uid, kind: 'comment_mention' });
const back = readUnsubscribeToken(SECRET, tok);
check(back?.t === 'notification' && back.userId === uid && back.kind === 'comment_mention', 'notification token round-trips', back);
const inv = readUnsubscribeToken(SECRET, unsubscribeToken(SECRET, { t: 'invitee', sessionId: uid, email: 'Sam@Cue.Example' }));
check(inv?.t === 'invitee' && inv.email === 'sam@cue.example', 'invitee token round-trips, address lowercased', inv);
check(readUnsubscribeToken('other', tok) === null, 'token from another secret refused');
const [body, mac] = tok.split('.');
const forged = `${Buffer.from(`n|${uid}|export_ready`).toString('base64url')}.${mac}`;
check(readUnsubscribeToken(SECRET, forged) === null && readUnsubscribeToken(SECRET, `${body}.x${mac.slice(1)}`) === null, 'changed scope or signature refused');
check(readUnsubscribeToken(SECRET, { $ne: null }) === null && readUnsubscribeToken(SECRET, 'junk') === null, 'malformed tokens refused');

// Suppression rules and the send path.
const hit = (reason: SuppressionHit['reason']): SuppressionHit => ({ reason });
check(blocks(hit('hard_bounce'), true) && blocks(hit('hard_bounce'), false), 'hard bounce blocks everything');
check(!blocks(hit('complaint'), true) && blocks(hit('complaint'), false), 'complaint blocks optional mail, lets security mail through');
check(blocks(hit('manual'), true) && !blocks(null, false), 'manual entry blocks; no entry never blocks');
check(reasonFor({ type: 'bounce', email: 'a@b.co', permanent: false }) === null && reasonFor({ type: 'bounce', email: 'a@b.co' }) === 'hard_bounce' && reasonFor({ type: 'complaint', email: 'a@b.co' }) === 'complaint', 'provider events map to reasons (soft bounce kept)');
check(parseProviderEvent({ type: 'bounce', email: 'nope' }) === null && parseProviderEvent({ type: 'open', email: 'a@b.co' }) === null, 'webhook refuses other shapes');

const deps = (reason: SuppressionHit['reason'] | null): PrepareDeps => ({
  lookup: async () => (reason ? { reason } : null), secret: SECRET, apiBase: 'https://api.cue.example/', messageIdDomain: 'mail.cue.example', supportEmail: 'help@cue.example',
});

async function sendPath(): Promise<void> {
  const base = { to: 'sam@cue.example', subject: 's', html: '<p>h</p>', text: 'h' };
  const blocked = await prepareMail({ ...base, kind: 'notify_comment_mention', unsubscribe: { t: 'notification', userId: uid, kind: 'comment_mention' } }, deps('complaint'));
  check(blocked.blocked, 'suppressed address: optional mail is not sent');
  const reset = await prepareMail({ ...base, kind: 'password_reset' }, deps('complaint'));
  check(!reset.blocked, 'complaint: password reset still goes');
  const bounced = await prepareMail({ ...base, kind: 'password_reset' }, deps('hard_bounce'));
  check(bounced.blocked, 'hard bounce: nothing goes');
  const ok = await prepareMail({ ...base, kind: 'webinar_live', unsubscribe: { t: 'registrant', registrantId: uid } }, deps(null));
  const url = !ok.blocked ? ok.mail.headers?.['List-Unsubscribe'] ?? '' : '';
  const token = url.replace(/^<https:\/\/api\.cue\.example\/api\/email\/unsubscribe\//, '').replace(/>$/, '');
  const scope = readUnsubscribeToken(SECRET, token);
  check(scope?.t === 'registrant' && scope.registrantId === uid, 'optional mail: List-Unsubscribe points at a token for that registrant', url);
  check(!ok.blocked && ok.mail.messageId?.endsWith('@mail.cue.example>') === true && ok.mail.kind === 'webinar_live', 'Message-ID and kind added');
  const reply = await prepareMail({ ...base, kind: 'support_reply' }, deps(null));
  check(!reply.blocked && reply.mail.replyTo === 'help@cue.example' && !reply.mail.headers?.['Auto-Submitted'], 'support reply: Reply-To the support inbox, not marked automated');
  const team = await prepareMail({ ...base, kind: 'support_team', replyTo: 'person@cue.example' }, deps(null));
  check(!team.blocked && team.mail.replyTo === 'person@cue.example', 'support to the team: Reply-To the person');
  const req = await prepareMail({ ...base, kind: 'session_invite', unsubscribe: { t: 'invitee', sessionId: uid, email: 'a@b.co' } }, deps(null));
  check(!req.blocked && !req.mail.headers?.['List-Unsubscribe'], 'required mail never gets List-Unsubscribe, even when given a scope');
}

// The inventory doc lists every kind.
const doc = fs.readFileSync(path.resolve(__dirname, '../../../../../docs/EMAILS.md'), 'utf8');
const missing = ALL_EMAIL_KINDS.filter((k) => !doc.includes(`\`${k}\``));
check(missing.length === 0, 'docs/EMAILS.md lists every kind', missing);
check(DEFAULT_SAMPLE.who.length > 0, 'sample data present');

void sendPath().then(() => {
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
});
