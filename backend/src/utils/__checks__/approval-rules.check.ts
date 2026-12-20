// Standalone check for approvals (utils/approvalRules.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/approval-rules.check.ts
//
// Asserts: the state machine (Draft -> In review -> Changes requested / Approved, withdraw, reopen,
// a new round clears earlier decisions, approved is locked against a new request); who may be named as an
// approver (owners, admins and editors, never viewers, outsiders or the maker); who may decide (named and
// still allowed, or a review link holder when links were allowed and the link allows comments and works);
// when the decisions add up to Approved (all named approvers; with none named, one link approval; any
// "request changes" wins); who may withdraw and reopen; and the "require approval" download gate.

import {
  applyDecision, approverVerdict, canRequest, cleanDue, cleanNote, dueStage, decideVerdict, DRAFT, downloadVerdict, isLocked, MAX_APPROVERS,
  MAX_NOTE, reopenVerdict, requestVerdict, startRound, statusOf, withdrawVerdict, type ApprovalState, type DecideActor,
} from '../approvalRules';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const MAKER = 'maker';
const ANN = 'ann';
const BEN = 'ben';
const member = (userId: string, role: 'owner' | 'admin' | 'editor' | 'viewer' | null = 'editor'): DecideActor => ({ kind: 'member', userId, role });
const link = (key: string, access: 'comment' | 'view' = 'comment', linkOpen = true): DecideActor => ({ kind: 'link', key, linkOpen, access });

// ---- Who may ask, who may be asked
t('editors, admins and owners may request; viewers and outsiders not', canRequest('editor') && canRequest('admin') && canRequest('owner') && !canRequest('viewer') && !canRequest(null));
t('an editor may be named', approverVerdict({ userId: ANN, role: 'editor' }, MAKER).ok);
t('an admin may be named', approverVerdict({ userId: ANN, role: 'admin' }, MAKER).ok);
t('the owner may be named', approverVerdict({ userId: ANN, role: 'owner' }, MAKER).ok);
t('a viewer may not be named', !approverVerdict({ userId: ANN, role: 'viewer' }, MAKER).ok);
t('someone outside the workspace may not be named', !approverVerdict({ userId: ANN, role: null }, MAKER).ok);
t('the maker may not approve their own work', !approverVerdict({ userId: MAKER, role: 'owner' }, MAKER).ok);

// ---- Starting a round
t('a request needs someone to decide', !requestVerdict(DRAFT, 0, false).ok);
t('links alone are enough', requestVerdict(DRAFT, 0, true).ok);
t(`at most ${MAX_APPROVERS} approvers`, !requestVerdict(DRAFT, MAX_APPROVERS + 1, false).ok && requestVerdict(DRAFT, MAX_APPROVERS, false).ok);
const round1 = startRound(MAKER, [ANN, BEN, ANN], false);
t('a round starts In review with everyone pending (names once)', round1.status === 'in_review' && round1.approvers.length === 2 && round1.approvers.every((a) => a.decision === 'pending'));
t('no second request while one is open', !requestVerdict(round1, 1, false).ok);

// ---- Deciding
t('a named editor may decide', decideVerdict(round1, member(ANN)).ok);
t('someone not named may not', !decideVerdict(round1, member('carl', 'admin')).ok);
t('a named approver who became a viewer may not', !decideVerdict(round1, member(ANN, 'viewer')).ok);
t('a named approver who left may not', !decideVerdict(round1, member(ANN, null)).ok);
t('a link holder may not when links were not allowed', !decideVerdict(round1, link('r:1')).ok);

const annYes = applyDecision(round1, member(ANN), 'approved');
t('one of two approvals keeps it In review', annYes.status === 'in_review');
const bothYes = applyDecision(annYes, member(BEN), 'approved');
t('every named approver approving makes it Approved', bothYes.status === 'approved');
t('Approved is locked', isLocked(bothYes.status) && !isLocked('in_review') && !isLocked('changes_requested') && !isLocked('draft'));
t('no decisions once Approved', !decideVerdict(bothYes, member(BEN)).ok);
t('an approved version cannot be sent again', !requestVerdict(bothYes, 1, false).ok);
const benNo = applyDecision(annYes, member(BEN), 'changes_requested');
t('one request for changes wins over approvals', benNo.status === 'changes_requested');
t('no decisions once changes were requested', !decideVerdict(benNo, member(ANN)).ok);
const round2 = startRound(MAKER, [ANN, BEN], false);
t('asking again after changes is allowed', requestVerdict(benNo, 2, false).ok);
t('a new round clears earlier decisions', round2.approvers.every((a) => a.decision === 'pending') && round2.status === 'in_review');
const changedMind = applyDecision(applyDecision(round2, member(ANN), 'changes_requested'), member(ANN), 'approved');
t('the rules alone let a decision be replaced (the flow stops it once the round ended)', changedMind.approvers.find((a) => a.userId === ANN)?.decision === 'approved');

// ---- Review links
const viaLink = startRound(MAKER, [], true);
t('a link holder with comment access may decide', decideVerdict(viaLink, link('r:1')).ok);
t('a view-only link may not', !decideVerdict(viaLink, link('r:1', 'view')).ok);
t('a revoked or expired link may not', !decideVerdict(viaLink, link('r:1', 'comment', false)).ok);
t('a link holder without a key (no name yet) may not', !decideVerdict(viaLink, link('')).ok);
t('with no named approvers one link approval approves', applyDecision(viaLink, link('r:1'), 'approved').status === 'approved');
const mixed = startRound(MAKER, [ANN], true);
t('with named approvers a link approval alone does not', applyDecision(mixed, link('r:1'), 'approved').status === 'in_review');
t('a link request for changes counts', applyDecision(mixed, link('r:1'), 'changes_requested').status === 'changes_requested');
const twice = applyDecision(applyDecision(viaLink, link('r:2'), 'changes_requested'), link('r:2'), 'approved');
t('a link holder deciding twice keeps one decision', twice.links.length === 1);
t('statusOf with nothing decided and no approvers stays In review', statusOf([], []) === 'in_review');

// ---- Withdraw, reopen
t('the maker may withdraw an open request', withdrawVerdict(round1, MAKER, 'editor').ok);
t('an admin may withdraw someone else’s', withdrawVerdict(round1, ANN, 'admin').ok);
t('another editor may not', !withdrawVerdict(round1, ANN, 'editor').ok);
t('nothing to withdraw in Draft or once Approved', !withdrawVerdict(DRAFT, MAKER, 'owner').ok && !withdrawVerdict(bothYes, MAKER, 'owner').ok);
t('owners and admins may reopen an approved version', reopenVerdict(bothYes, 'owner').ok && reopenVerdict(bothYes, 'admin').ok);
t('editors may not reopen', !reopenVerdict(bothYes, 'editor').ok);
t('only an approved version can be reopened', !reopenVerdict(round1, 'owner').ok);

// ---- Download gate
const gate = (over: Partial<Parameters<typeof downloadVerdict>[0]>) => downloadVerdict({ required: true, status: null, role: 'editor', isApprover: false, ...over }).ok;
t('without the setting everyone downloads', downloadVerdict({ required: false, status: null, role: 'viewer', isApprover: false }).ok);
t('with it, an editor cannot download a draft', !gate({}));
t('with it, an editor cannot download while in review', !gate({ status: 'in_review' }));
t('with it, an approved export downloads', gate({ status: 'approved', role: 'viewer' }));
t('with it, owners and admins always may', gate({ role: 'admin' }) && gate({ role: 'owner' }));
t('with it, a named approver of an open request may (to watch it)', gate({ status: 'in_review', isApprover: true }));

// ---- Notes
t('notes are trimmed and capped', cleanNote('  fix the intro  ') === 'fix the intro' && cleanNote('x'.repeat(MAX_NOTE + 50)).length === MAX_NOTE && cleanNote(5) === '');

// ---- A post (anyOne): one approval releases it; owners and admins decide unnamed, never the maker or an unnamed editor
const post: ApprovalState = { ...startRound(MAKER, [ANN], false), anyOne: true };
t('post: an unnamed admin may decide', decideVerdict(post, member(BEN, 'admin')).ok);
t('post: an unnamed editor may not', !decideVerdict(post, member(BEN, 'editor')).ok);
t('post: the maker may not, even as owner', !decideVerdict(post, member(MAKER, 'owner')).ok);
const byAdmin = applyDecision(post, member(BEN, 'admin'), 'approved');
t('post: one approval is enough, the admin joins the list', byAdmin.status === 'approved' && byAdmin.approvers.length === 2);
t('post: request changes still wins', statusOf([{ userId: ANN, decision: 'approved' }, { userId: BEN, decision: 'changes_requested' }], [], true) === 'changes_requested');

// ---- Due dates
const NOW = Date.parse('2027-01-05T12:00:00Z');
const H = 3600_000;
t('due: empty is none', (() => { const r = cleanDue('', NOW); return r.ok && r.at === null; })());
t('due: under an hour, over a year, or garbage refused', !cleanDue(new Date(NOW + 10 * 60_000).toISOString(), NOW).ok && !cleanDue(new Date(NOW + 400 * 24 * H).toISOString(), NOW).ok && !cleanDue('soon', NOW).ok);
t('due: tomorrow accepted', cleanDue(new Date(NOW + 30 * H).toISOString(), NOW).ok);
const open = { status: 'in_review' as const, round: 2, dueAt: new Date(NOW + 5 * H) };
t('due: within a day -> soon, once per round', dueStage(open, NOW) === 'soon' && dueStage({ ...open, sent: { soon: 2 } }, NOW) === 'none' && dueStage({ ...open, sent: { soon: 1 } }, NOW) === 'soon');
t('due: past -> late, once per round', dueStage({ ...open, dueAt: new Date(NOW - H), sent: { soon: 2 } }, NOW) === 'late' && dueStage({ ...open, dueAt: new Date(NOW - H), sent: { late: 2 } }, NOW) === 'none');
t('due: decided or far off -> nothing', dueStage({ ...open, status: 'approved' }, NOW) === 'none' && dueStage({ ...open, dueAt: new Date(NOW + 48 * H) }, NOW) === 'none');

const sample: ApprovalState = DRAFT;
t('Draft is the starting state', sample.status === 'draft' && sample.approvers.length === 0);

if (failed) { process.stdout.write(`\n${failed} failed\n`); process.exit(1); }
process.stdout.write('\nall approval rule checks passed\n');
