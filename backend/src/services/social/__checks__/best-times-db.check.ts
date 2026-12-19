/**
 * Best posting times against a real Mongo (social-best-time).
 *
 *   run:   npx tsx src/services/social/__checks__/best-times-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017); its own database, dropped at the end.
 *
 * Asserts: only the caller's current workspace's published posts count (another workspace's
 * results and unpublished posts never do); the workspace's posting-time zone wins over the asked
 * one; with too few results every platform says 'typical' with a next time; with enough, YouTube
 * gives its own best slot and the next time is that slot.
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('best-times');

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => { if (!ok) failed++; process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`); };

async function main(): Promise<void> {
  await openCheckDb('best-times');
  const mongoose = (await import('mongoose')).default;
  const { SocialPost } = await import('../../../models/SocialPost');
  const { PostingSchedule } = await import('../../../models/PostingSchedule');
  const { Workspace } = await import('../../../models/Workspace');
  const User = (await import('../../../models/User')).default;
  const { bestTimesFor } = await import('../bestTimes');
  const id = () => new mongoose.Types.ObjectId();
  const [me, other] = [id(), id()];
  const ws = await Workspace.create({ name: 'Team', ownerId: me, members: [{ userId: me, role: 'owner' }] });
  const ws2 = await Workspace.create({ name: 'Other', ownerId: other, members: [{ userId: other, role: 'owner' }] });
  await User.collection.insertMany([{ _id: me, email: 'me@example.test', name: 'Me', currentWorkspaceId: ws._id }, { _id: other, email: 'o@example.test', name: 'O', currentWorkspaceId: ws2._id }]);
  const now = Date.UTC(2026, 11, 7, 10, 0); // Monday
  const row = (wsId: unknown, day: number, hour: number, views: number, week: number, status = 'published') => ({
    userId: me, workspaceId: wsId, accountId: id(), platform: 'youtube', status, source: { kind: 'clip', id: id(), name: 'c' }, fields: {},
    publishedAt: new Date(Date.UTC(2026, 11, 7 + day - week * 7, hour)), metrics: { latest: { views } }, createdAt: new Date(), updatedAt: new Date(),
  });

  const empty = await bestTimesFor(String(me), 'Europe/Berlin', now);
  t('no results: every platform typical, with a next time', empty.platforms.length === 6 && empty.platforms.every((p) => p.source === 'typical' && p.next !== null) && empty.timeZone === 'Europe/Berlin');

  await SocialPost.collection.insertMany([
    ...[1, 2, 3, 4].map((w) => row(ws._id, 2, 18, 9000 + w, w)),
    ...[1, 2, 3, 4].map((w) => row(ws._id, 0, 9, 100 + w, w)),
    // Another workspace's huge Sunday and this one's unpublished posts never count.
    ...[1, 2, 3, 4, 5, 6].map((w) => row(ws2._id, 6, 20, 1e7, w)),
    ...[1, 2, 3].map((w) => row(ws._id, 6, 20, 1e7, w, 'failed')),
  ]);
  await PostingSchedule.create({ workspaceId: ws._id, userId: me, timeZone: 'UTC', slots: [] });
  const mine = await bestTimesFor(String(me), 'Europe/Berlin', now);
  const yt = mine.platforms.find((p) => p.platform === 'youtube')!;
  t('the posting-time zone wins', mine.timeZone === 'UTC');
  t('own results: youtube is yours, best slot Wednesday 18:00', yt.source === 'yours' && yt.posts === 8 && yt.slots[0].day === 2 && yt.slots[0].hour === 18, JSON.stringify(yt.slots));
  t('only this workspace and only published posts', !yt.slots.some((s) => s.day === 6));
  t('next time is the coming Wednesday 18:00', yt.next === new Date(Date.UTC(2026, 11, 9, 18)).toISOString(), String(yt.next));
  t('other platforms stay typical', mine.platforms.filter((p) => p.platform !== 'youtube').every((p) => p.source === 'typical'));
}

main()
  .catch((e: Error) => { failed++; process.stdout.write(`FAIL crashed  ${e.stack ?? e.message}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
    process.exit(failed ? 1 : 0);
  });
