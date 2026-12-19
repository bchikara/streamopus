/**
 * The inbox (services/notify.ts, services/notifications.ts) against a real
 * local Mongo: a repeated event is stored once, the unread count, paging,
 * marking some or all read (never someone else's), and the email kinds.
 *
 *   run:   npx tsx src/services/__checks__/notifications.check.ts
 *   needs: a local mongod on :27017. Uses two throwaway user ids (no User
 *          rows, so no email can go out) and removes their rows at the end.
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

async function main(): Promise<void> {
  await openCheckDb('notifications');
  const { Notification } = await import('../../models/Notification');
  await Notification.init();
  const { notify, storeNotification } = await import('../notify');
  const n = await import('../notifications');

  const me = String(new mongoose.Types.ObjectId());
  const other = String(new mongoose.Types.ObjectId());
  try {
    // Dedupe: the same key twice is one row; the second store says so.
    const first = await storeNotification(me, 'export_ready', { title: 'A is exported', link: '/dashboard/edit/x', dedupeKey: 'export_ready:1' });
    const again = await storeNotification(me, 'export_ready', { title: 'A is exported', dedupeKey: 'export_ready:1' });
    check(first !== null && again === null, 'a repeated key is stored once', { first: Boolean(first), again: Boolean(again) });
    await Promise.all([1, 2, 3].map(() => notify(me, 'take_ready', { title: 'B is ready', dedupeKey: 'take_ready:race' })));
    check(await Notification.countDocuments({ userId: me, dedupeKey: 'take_ready:race' }) === 1, 'the same event at once from three workers is one row');
    const other1 = await storeNotification(other, 'export_ready', { title: 'Theirs', dedupeKey: 'export_ready:1' });
    check(other1 !== null, 'the same key for another person is their own row');

    // What is stored is cleaned.
    const odd = await storeNotification(me, 'upload_failed', { title: 'x'.repeat(400), link: 'https://evil.example/', dedupeKey: 'odd' });
    check(odd?.title.length === 200 && odd?.link === undefined, 'title capped, an outside link is dropped', { len: odd?.title.length, link: odd?.link });
    const proto = await storeNotification(me, 'upload_failed', { title: 'p', link: '//evil.example/x', dedupeKey: 'odd2' });
    check(proto?.link === undefined, 'a protocol-relative link is dropped');
    check(await storeNotification('not-an-id', 'take_ready', { title: 'x' }) === null, 'no valid user: nothing stored');

    for (let i = 0; i < 4; i++) await storeNotification(me, 'clips_ready', { title: `C${i}`, dedupeKey: `clips:${i}` });
    // Rows now: export_ready, take_ready, 2x upload_failed, 4x clips_ready = 8, all unread.
    const page1 = await n.listNotifications(me, { before: null, limit: 5 });
    check(page1.unread === 8 && page1.notifications.length === 5 && page1.next !== null, 'first page: five, eight unread, a next cursor', { unread: page1.unread, len: page1.notifications.length });
    check(page1.notifications[0].title === 'C3', 'newest first', page1.notifications[0].title);
    const page2 = await n.listNotifications(me, { before: page1.next, limit: 5 });
    check(page2.notifications.length === 3 && page2.next === null, 'second page: the rest, no cursor', page2.notifications.length);
    check(!page2.notifications.some((x) => page1.notifications.some((y) => y.id === x.id)), 'pages do not overlap');
    check(page1.notifications.every((x) => x.title !== 'Theirs'), 'only the caller\'s rows are listed');

    // Mark read: some, then someone else's (nothing changes), then all.
    const two = page1.notifications.slice(0, 2).map((x) => x.id);
    check(await n.markRead(me, { ids: two }) === 6, 'two read: six unread');
    check(await n.markRead(me, { ids: [String(other1?._id), 'nonsense'] }) === 6, 'someone else\'s id and junk change nothing');
    check(await n.unreadCount(other) === 1, 'their row stays unread');
    check(await n.markRead(me, { ids: [] }) === 6, 'an empty list reads nothing (not everything)');
    check(await n.markRead(me, { all: true }) === 0, 'all read: none unread');
    check(await n.unreadCount(other) === 1, 'reading all of mine leaves theirs');

    // Parsing.
    check(JSON.stringify(n.parseReadBody({ all: true })) === '{"all":true}' && n.parseReadBody({ ids: [1] }) === null && n.parseReadBody({}) === null, 'read body');
    check(n.parseListQuery({ limit: '999' }).limit === n.MAX_PAGE_SIZE && n.parseListQuery({ before: { $gt: '' } }).before === null, 'list query is capped and ignores operators');
    check(JSON.stringify(await n.setEmailKinds(me, ['export_ready', 'bogus', 'export_ready'])) === '["export_ready"]' && await n.setEmailKinds(me, 'all') === null, 'email kinds: known ones once; not a list is refused');
  } finally {
    await Notification.deleteMany({ userId: { $in: [me, other] } });
    await closeCheckDb();
  }
  process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e: unknown) => {
  process.stdout.write(`FAIL crashed ${(e as Error).message}\n`);
  process.exit(1);
});
