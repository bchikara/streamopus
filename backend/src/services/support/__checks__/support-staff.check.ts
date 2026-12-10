/**
 * The staff side of support, pure parts (services/support/staffRules.ts,
 * statusRules.ts, the support email templates, diagnostics errors in
 * supportRules.ts): who is staff, the reply-time clock and SLA chips, signed
 * reply-by-email addresses, reading an inbound email, the public status view
 * (no internal names), and that the person's view never carries notes.
 *
 *   run: npx tsx src/services/support/__checks__/support-staff.check.ts
 */
import mongoose from 'mongoose';
import {
  bareAddress, deriveWaitingSince, hashFromAddress, isStaffId, personState, readInbound, replyAddressFor, replyPromise,
  slaState, staffIds, stripQuotedReply, threadFromHash, viewFilter, viewSort, webhookSignature, asInboxView,
  inboxSummary, median, replyTimes, ticketTimes,
} from '../staffRules';
import { contextLines, sanitizeContext } from '../supportRules';
import { parseNotice, publicStatus, type HealthLike } from '../statusRules';
import { supportReplyMail, supportTeamMail } from '../../email/templates/support';
import { threadView } from '../supportThreads';
import type { ISupportThread } from '../../../models/SupportThread';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const T = '6650f0c2a1b2c3d4e5f60718';
const H = 3600_000;

function staff(): void {
  const s = staffIds(`${A}, junk ,,${B.toUpperCase()}`, '');
  check(s.size === 2 && isStaffId(s, A) && isStaffId(s, B), 'staff list parsed, junk dropped, case-insensitive');
  check(!isStaffId(s, 'cccccccccccccccccccccccc') && !isStaffId(s, undefined), 'others are not staff');
  check(staffIds('', A).has(A), 'ADMIN_USER_ID is staff');
  check(staffIds('', '').size === 0, 'nobody listed: inbox off');
}

function clock(): void {
  const t0 = new Date('2026-11-30T10:00:00Z');
  const msgs = [
    { from: 'person', createdAt: t0 }, { from: 'team', createdAt: new Date(t0.getTime() + H) },
    { from: 'person', createdAt: new Date(t0.getTime() + 2 * H) }, { from: 'person', createdAt: new Date(t0.getTime() + 3 * H) },
  ];
  check(deriveWaitingSince(msgs)?.getTime() === t0.getTime() + 2 * H, 'waiting since the first unanswered message after the last team reply');
  check(deriveWaitingSince(msgs.slice(0, 2)) === null, 'team spoke last: not waiting');
  check(personState({ status: 'open', messages: msgs }) === 'waiting', 'person spoke last: waiting');
  check(personState({ status: 'open', messages: msgs.slice(0, 2) }) === 'answered', 'team spoke last: answered');
  check(personState({ status: 'closed', messages: msgs }) === 'closed', 'closed wins');
  check(slaState(t0, 24, new Date(t0.getTime() + 2 * H)).state === 'ok', 'early: ok');
  check(slaState(t0, 24, new Date(t0.getTime() + 19 * H)).state === 'soon', 'last quarter: soon');
  const late = slaState(t0, 24, new Date(t0.getTime() + 25 * H));
  check(late.state === 'breached' && late.dueAt?.getTime() === t0.getTime() + 24 * H, 'past the promise: breached, due at +24 h');
  check(slaState(null, 24, t0).state === 'none', 'answered: no chip');
  check(slaState(t0, 2, new Date(t0.getTime() + 1.5 * H)).state === 'soon', 'short promise: soon within the last hour');
  check(replyPromise(4) === 'a few hours' && replyPromise(24) === 'a day' && replyPromise(48) === '2 days' && replyPromise(8) === '8 hours', 'promise words');
}

function views(): void {
  check(JSON.stringify(viewFilter('mine', A)) === JSON.stringify({ status: 'open', assigneeId: A }), 'mine = open and assigned to me');
  check(JSON.stringify(viewFilter('unassigned', A)) === JSON.stringify({ status: 'open', assigneeId: null }), 'unassigned');
  check(viewSort('waiting').waitingSince === 1 && viewSort('closed').updatedAt === -1, 'waiting: longest wait first; others newest');
  check(asInboxView('nope') === 'waiting' && asInboxView('closed') === 'closed', 'unknown view falls back to waiting');
}

function inbound(): void {
  const secret = 'inbound-secret';
  const addr = replyAddressFor(T, 'reply@in.cue.example', secret);
  check(!!addr && addr.startsWith(`reply+${T}.`) && addr.endsWith('@in.cue.example'), 'per-thread signed address', addr);
  check(replyAddressFor(T, 'reply@in.cue.example', '') === undefined && replyAddressFor(T, '', secret) === undefined, 'off without address or secret');
  const hash = hashFromAddress(`Cue <${addr}>`);
  check(threadFromHash(hash, secret) === T, 'hash from the To address resolves the thread');
  check(threadFromHash(`${T}.0000000000000000`, secret) === null, 'forged signature refused');
  check(threadFromHash(hash, 'other-secret') === null, 'other secret refused');
  check(threadFromHash(`${B}.${hash?.split('.')[1]}`, secret) === null, 'signature of one thread does not open another');
  check(bareAddress('Sam <Sam@Mail.com>') === 'sam@mail.com' && bareAddress('nope') === null, 'bare sender address');
  const text = 'Thanks, that worked!\n\nOn Mon, 30 Nov 2026 at 10:00, Cue <reply@cue> wrote:\n> Try another browser';
  check(stripQuotedReply(undefined, text) === 'Thanks, that worked!', 'quoted reply cut', stripQuotedReply(undefined, text));
  check(stripQuotedReply('Provider stripped', text) === 'Provider stripped', "provider's stripped reply wins");
  check(stripQuotedReply(undefined, 'Hi\n-- \nSam, sent from my phone') === 'Hi', 'signature cut');
  const pm = readInbound({ FromFull: { Email: 'sam@mail.com' }, MailboxHash: hash, TextBody: text });
  check(pm.from === 'sam@mail.com' && pm.hash === hash && pm.body === 'Thanks, that worked!', 'Postmark inbound read');
  const gen = readInbound({ from: 'Sam <sam@mail.com>', to: addr, text: 'Plain' });
  check(gen.hash === hash && gen.body === 'Plain', 'generic inbound read, hash from To');
  check(webhookSignature('{"a":1}', 's') === webhookSignature('{"a":1}', 's') && webhookSignature('{"a":1}', 's').startsWith('sha256='), 'webhook signature stable');
}

function diagnostics(): void {
  const ctx = sanitizeContext({
    page: 'studio',
    errors: [
      ...Array.from({ length: 6 }, (_, i) => ({ message: `Error ${i}`, at: '2026-11-30T10:00:00Z' })),
      { message: 'Failed for sam@mail.com token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghijk', at: '2026-11-30T10:01:00Z', where: '/studio/x?token=secret' },
      { message: 'no time' }, 'junk',
    ],
  });
  const errs = ctx?.errors ?? [];
  check(errs.length === 3, 'only the last 5 entries are read, junk dropped', errs.length);
  const last = errs[errs.length - 1];
  check(!!last && !last.message.includes('sam@mail.com') && !last.message.includes('eyJ') && last.where === '/studio/x', 'errors scrubbed, query string cut', last);
  check(contextLines(ctx).some((l) => l.startsWith('Browser error: Error 4')), 'errors shown to the team');
}

function status(): void {
  const healthy: HealthLike = { hard: { mongodb: 'ok', redis: 'ok', storage: 'ok' }, soft: { livekit: 'ok', transcription: 'ok' }, queues: {} };
  const now = new Date('2026-11-30T10:00:00Z');
  check(publicStatus(healthy, null, [], now).overall === 'operational', 'all ok: operational');
  const soon = publicStatus(healthy, null, [], now, new Set(['publishing']));
  check(soon.components.find((c) => c.id === 'publishing')?.state === 'coming-soon' && soon.overall === 'operational', 'a part not turned on shows Coming soon, never Working, and leaves the overall line alone', soon.components);
  const soonDown = publicStatus({ ...healthy, queues: { 'social-publish': { state: 'failing' } } }, null, [], now, new Set(['publishing']));
  check(soonDown.overall === 'operational', 'a queue of a part not turned on does not raise the overall line', soonDown.overall);
  check(publicStatus(healthy, null, [], now).components.find((c) => c.id === 'publishing')?.state === 'operational', 'publishing turned on: Working as before');
  const live = publicStatus({ ...healthy, soft: { ...healthy.soft, livekit: 'error' } }, null, [], now);
  check(live.overall === 'outage' && live.components.find((c) => c.id === 'live')?.state === 'outage', 'LiveKit down: live studio outage');
  const slow = publicStatus({ ...healthy, queues: { transcription: { state: 'backlog' } } }, null, [], now);
  check(slow.components.find((c) => c.id === 'processing')?.state === 'degraded', 'queue backlog: degraded');
  const notice = { level: 'maintenance' as const, body: 'Upgrading storage', startedAt: now.toISOString(), resolvedAt: null };
  check(publicStatus(healthy, notice, [], now).overall === 'degraded', 'a notice raises the overall line');
  const json = JSON.stringify(live);
  check(!/mongodb|redis|livekit|take-assembly/.test(json), 'no internal names on the public page');
  check(parseNotice({ level: 'outage', body: ' Down ' }).body === 'Down' && !!parseNotice({ level: 'bad', body: 'x' }).error && !!parseNotice({ level: 'outage', body: '' }).error, 'notice parsed');
}

function mails(): void {
  const withInbox = supportTeamMail({ who: 'Sam', role: 'guest', isNew: true, body: 'Help', diagnostics: [], threadId: T, inboxLink: 'https://cue.example/support/inbox?thread=x' });
  check(withInbox.text.includes('Open in the inbox') && !withInbox.text.includes('curl'), 'inbox on: link, no curl');
  const keyOnly = supportTeamMail({ who: 'Sam', role: 'guest', isNew: true, body: 'Help', diagnostics: [], threadId: T, threadLink: 'https://api/x', replyCommand: 'curl -X POST' });
  check(keyOnly.text.includes('curl -X POST'), 'inbox off: curl command');
  check(supportReplyMail({ body: 'Hi', inbound: true }).text.includes('lands in the same conversation'), 'inbound on: reply by email promised');
  check(!supportReplyMail({ body: 'Hi' }).text.includes('lands in the same conversation'), 'inbound off: not promised');
}

function personView(): void {
  const doc = {
    _id: new mongoose.Types.ObjectId(T), status: 'open', userId: new mongoose.Types.ObjectId(A), role: 'guest',
    messages: [{ _id: new mongoose.Types.ObjectId(), from: 'team', body: 'Hi', createdAt: new Date(), staffId: new mongoose.Types.ObjectId(B) }],
    notes: [{ _id: new mongoose.Types.ObjectId(), authorId: new mongoose.Types.ObjectId(B), body: 'SECRET NOTE', createdAt: new Date() }],
    assigneeId: new mongoose.Types.ObjectId(B), createdAt: new Date(), updatedAt: new Date(),
  } as unknown as ISupportThread;
  const v = JSON.stringify(threadView(doc));
  check(!v.includes('SECRET NOTE') && !v.includes(B) && !v.includes('assignee'), "person's view has no notes, assignee or staff id");
  check(threadView(doc).state === 'answered', 'person view carries the state');
  const waiting = { ...doc, status: 'open', waitingSince: new Date(Date.UTC(2026, 11, 1, 9, 0)), messages: [
    { _id: new mongoose.Types.ObjectId(), from: 'person', body: 'Help', createdAt: new Date(Date.UTC(2026, 11, 1, 9, 0)) },
  ] } as unknown as ISupportThread;
  check(threadView(waiting).waitingSince === '2026-12-01T09:00:00.000Z' && threadView(waiting).lastReplyMins === null, 'person view: waiting since, no reply time yet');
  const replied = { ...doc, waitingSince: null, messages: [
    { _id: new mongoose.Types.ObjectId(), from: 'person', body: 'Help', createdAt: new Date(Date.UTC(2026, 11, 1, 9, 0)) },
    { _id: new mongoose.Types.ObjectId(), from: 'team', body: 'Hi', createdAt: new Date(Date.UTC(2026, 11, 1, 11, 5)), staffId: new mongoose.Types.ObjectId(B) },
  ] } as unknown as ISupportThread;
  check(threadView(replied).lastReplyMins === 125 && threadView(replied).waitingSince === null, 'person view: the reply took 2 h 5 min');
}

/** Reply and resolution times (prod-human-support). */
function times(): void {
  const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 9, min));
  const msgs = [
    { from: 'person', createdAt: at(0) }, { from: 'person', createdAt: at(5) }, { from: 'team', createdAt: at(40) },
    { from: 'team', createdAt: at(41) }, { from: 'person', createdAt: at(50) }, { from: 'team', createdAt: at(55) },
  ];
  check(JSON.stringify(replyTimes(msgs)) === '[40,5]', 'reply times count from the first unanswered message; a second team message in a row is not one', replyTimes(msgs));
  check(replyTimes([{ from: 'person', createdAt: at(0) }]).length === 0, 'no reply yet: no time');
  const closed = ticketTimes({ createdAt: at(0), firstReplyAt: at(40), resolvedAt: at(90), status: 'closed' });
  check(closed.firstResponseMins === 40 && closed.resolutionMins === 90, 'first response and resolution minutes', closed);
  check(ticketTimes({ createdAt: at(0), firstReplyAt: at(40), resolvedAt: at(90), status: 'open' }).resolutionMins === null, 'reopened: no resolution time');
  check(median([5, 1, 3]) === 3 && median([1, 2, 3, 4]) === 3 && median([]) === null, 'median');
  const now = new Date(Date.UTC(2026, 11, 2, 12, 0));
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);
  const s = inboxSummary(
    [
      { createdAt: hoursAgo(30), firstReplyAt: hoursAgo(29), resolvedAt: hoursAgo(20), status: 'closed' },
      { createdAt: hoursAgo(50), firstReplyAt: hoursAgo(20), status: 'open' },
      { createdAt: hoursAgo(2), status: 'open', waitingSince: hoursAgo(2) },
    ],
    [{ createdAt: hoursAgo(30), status: 'open', waitingSince: hoursAgo(30) }, { createdAt: hoursAgo(21), status: 'open', waitingSince: hoursAgo(21) }, { createdAt: hoursAgo(2), status: 'open', waitingSince: hoursAgo(2) }],
    24, now,
  );
  check(s.conversations === 3 && s.medianFirstResponseMins === 930 && s.medianResolutionMins === 600, 'summary medians', s);
  check(s.withinPromisePct === 50, 'share of first replies within the promise', s.withinPromisePct);
  check(s.overdue === 1 && s.dueSoon === 1, 'overdue and due soon counted from open threads', s);
  check(inboxSummary([], [], 24, now).withinPromisePct === null, 'no replies yet: no share');
}

staff();
times();
clock();
views();
inbound();
diagnostics();
status();
mails();
personView();
process.stdout.write(`${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
