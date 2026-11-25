// Standalone check for who may do what with review comments and links (services/review/access.ts).
//
//   run (from backend/):  npx tsx src/services/review/__checks__/review-access.check.ts
//
// Asserts: the owner may do everything; an open comment link lets its holder view, comment, and resolve or
// delete only their own; a view-only link never writes; revoked or expired links allow nothing; nobody but the
// owner manages links; reviewers are matched by their key id only, members by account only.

import { abilities, can, isAuthor, type Actor } from '../access';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

const now = Date.UTC(2026, 10, 25);
const DAY = 24 * 3600 * 1000;
const commentLink = { access: 'comment' as const };
const viewLink = { access: 'view' as const };
const owner: Actor = { kind: 'owner', userId: 'o1' };
const member: Actor = { kind: 'member', userId: 'm1', link: commentLink };
const reviewer: Actor = { kind: 'reviewer', reviewerId: 'r1', link: commentLink };
const watcher: Actor = { kind: 'reviewer', reviewerId: 'r2', link: viewLink };
const revoked: Actor = { kind: 'member', userId: 'm1', link: { ...commentLink, revokedAt: new Date(now - DAY) } };
const expired: Actor = { kind: 'reviewer', reviewerId: 'r1', link: { ...commentLink, expiresAt: new Date(now - 1) } };
const noKey: Actor = { kind: 'reviewer', reviewerId: '', link: commentLink };

const byReviewer = { reviewerId: 'r1' };
const byMember = { userId: 'm1' };
const byOther = { userId: 'x9' };

for (const a of ['view', 'comment', 'resolve', 'delete', 'manage-links'] as const) t(`owner may ${a}`, can(owner, a, now, byOther));
t('member views', can(member, 'view', now));
t('member comments', can(member, 'comment', now));
t('member resolves own thread', can(member, 'resolve', now, byMember));
t('member cannot resolve another', !can(member, 'resolve', now, byOther));
t('member deletes own', can(member, 'delete', now, byMember));
t('member cannot delete another', !can(member, 'delete', now, byOther));
t('member cannot manage links', !can(member, 'manage-links', now));
t('reviewer comments', can(reviewer, 'comment', now));
t('reviewer deletes own', can(reviewer, 'delete', now, byReviewer));
t('reviewer cannot delete a member comment', !can(reviewer, 'delete', now, byMember));
t('reviewer cannot delete with a different key', !can(reviewer, 'delete', now, { reviewerId: 'r2' }));
t('view-only link views', can(watcher, 'view', now));
t('view-only link cannot comment', !can(watcher, 'comment', now));
t('view-only link cannot delete even own', !can(watcher, 'delete', now, { reviewerId: 'r2' }));
t('revoked link: nothing', !can(revoked, 'view', now) && !can(revoked, 'comment', now));
t('expired link: nothing', !can(expired, 'view', now) && !can(expired, 'delete', now, byReviewer));
t('no key never matches an author without one', !isAuthor(noKey, { reviewerId: null }) && !isAuthor(noKey, { reviewerId: '' }));
t('member is not the author of a same-id reviewer comment', !isAuthor(member, { reviewerId: 'm1' }));
t('reviewer is not the author of an account comment', !isAuthor(reviewer, { userId: 'r1' }));
t('abilities for owner', JSON.stringify(abilities(owner, now)) === JSON.stringify({ comment: true, resolveAny: true, manageLinks: true }));
t('abilities for view-only', JSON.stringify(abilities(watcher, now)) === JSON.stringify({ comment: false, resolveAny: false, manageLinks: false }));
t('missing comment facts refuse resolve', !can(member, 'resolve', now));

process.stdout.write(`${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
