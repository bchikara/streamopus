// Standalone check for live viewer numbers (tracker ana-live-viewers): the
// maths (average, peak, watch time, thinning), the adapters (YouTube reads
// charged to the shared quota and held back before they eat the upload
// budget; no reader = "not connected" with no call), Cue's own presence
// counting, and a whole stream through the collector with fake LiveKit,
// fake platforms and in-memory stores. No database, no Redis, no network.
//
//   run (from backend/):  npx tsx src/services/viewers/__checks__/live-viewers.check.ts

import { downsample, liveTotal, summarize, watchSeconds, MAX_POINTS, CUE_WATCH, destKey } from '../../../utils/viewerStats';
import { memoryQuotaStore, pacificDay, uploadCost } from '../../social/quota';
import { adapterFor, cueWatchAdapter, RESERVE_UPLOADS, twitchAdapter, youtubeAdapter, type AdapterSet } from '../adapters';
import { memoryPresence, PRESENT_MS } from '../presence';
import { memoryRunStore } from '../runStore';
import { ensureViewerRun, liveSnapshot, setCollectorDeps, settleStale, stopAll, tickNow, type LivePayload } from '../collector';

let n = 0;
let fail = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${ok || detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

function maths(): void {
  const rs = [{ at: 0, n: 2 }, { at: 30_000, n: 4 }, { at: 60_000, n: 6 }];
  const s = summarize(rs, 90_000, 9);
  check(s.avg === 4 && s.peak === 6 && s.peakAt === 60_000 && s.unique === 9, 'average, peak, peak time, unique', s);
  check(watchSeconds(rs, 90_000) === (2 + 4 + 6) * 30, 'watch time = viewers x time each reading holds', watchSeconds(rs, 90_000));
  check(watchSeconds([{ at: 0, n: 10 }, { at: 600_000, n: 10 }], 600_000) === 10 * 60, 'a 10 min gap counts as at most 60 s');
  check(summarize([], 1000).avg === null && summarize([], 1000).peak === null, 'no readings: nothing claimed');
  check(summarize([{ at: 0, n: Number.NaN }, { at: 1, n: -1 }, { at: 2, n: 3 }], 10).peak === 3, 'bad readings ignored');
  const long = Array.from({ length: 480 }, (_, i) => ({ at: i * 30_000, n: i === 200 ? 999 : 10 }));
  const thin = downsample(long);
  check(thin.length <= MAX_POINTS && thin.length > 100, 'a 4 h stream thins to at most 120 points', thin.length);
  check(summarize(long, 480 * 30_000).peak === 999, 'peak comes from the full readings, not the thinned ones');
  check(downsample(rs).length === 3, 'short streams kept as they are');
  check(liveTotal([{ key: 'a', label: 'A', status: 'counting', n: 3 }, { key: 'b', label: 'B', status: 'not-connected', n: null }, { key: 'c', label: 'C', status: 'counting', n: 4 }]) === 7, 'live total sums what is known');
  check(liveTotal([{ key: 'b', label: 'B', status: 'not-connected', n: null }]) === null, 'live total null when nothing is known');
  check(destKey('YouTube') === 'youtube' && destKey('Custom') === 'custom', 'destination keys');
}

async function adapters(): Promise<void> {
  const ctx = { sessionId: 's1', hostId: 'h', now: Date.UTC(2026, 10, 27, 18) };
  const quota = memoryQuotaStore();
  let calls = 0;
  const none = youtubeAdapter({ reader: null, quota, dailyLimit: 10_000, uploadUnits: 1600 });
  check((await none.read(ctx)).status === 'not-connected' && quota.days.size === 0, 'YouTube without a reader: not connected, no units spent');
  const yt = youtubeAdapter({ reader: async () => { calls++; return 42; }, quota, dailyLimit: 10_000, uploadUnits: 1600 });
  const r = await yt.read(ctx);
  check(r.status === 'counting' && r.n === 42 && quota.days.get(pacificDay(ctx.now)) === 1, 'YouTube read costs 1 unit on the shared budget', { r, used: quota.days.get(pacificDay(ctx.now)) });
  // Fill the day up to just inside the reserve kept for uploads.
  const reserve = RESERVE_UPLOADS * uploadCost(1600, true);
  quota.days.set(pacificDay(ctx.now), 10_000 - reserve);
  const held = await yt.read(ctx);
  check(held.status === 'quota' && calls === 1, 'YouTube read waits rather than eat into the upload reserve', { held, calls });
  check(yt.everyMs >= 60_000, 'YouTube read at most once a minute');
  check((await twitchAdapter(null).read(ctx)).status === 'not-connected', 'Twitch without a reader: not connected');
  check((await twitchAdapter(async () => 7).read(ctx)).n === 7, 'Twitch reader count');
  const set: AdapterSet = { cue: cueWatchAdapter(memoryPresence()), youtube: yt, twitch: twitchAdapter(null) };
  check(adapterFor(set, 'Custom').key === 'custom' && adapterFor(set, 'YouTube') === yt, 'adapter per platform');
}

async function presenceCount(): Promise<void> {
  const p = memoryPresence();
  const t = 1_000_000;
  await p.note('s', CUE_WATCH, 'reg-1', t);
  await p.note('s', CUE_WATCH, 'reg-1', t + 30_000);
  await p.note('s', CUE_WATCH, 'reg-2', t);
  check(await p.count('s', CUE_WATCH, t + 30_000) === 2, 'two people watching (one pinged twice)');
  check(await p.count('s', CUE_WATCH, t + PRESENT_MS + 1) === 1, 'a viewer who stopped pinging drops off');
  check(await p.unique('s', CUE_WATCH) === 2, 'distinct viewers');
  await p.clear('s', CUE_WATCH);
  check(await p.unique('s', CUE_WATCH) === 0, 'cleared after the stream');
}

async function collector(): Promise<void> {
  const store = memoryRunStore();
  const presence = memoryPresence();
  const pushed: LivePayload[] = [];
  let platforms: string[] | null = ['YouTube', 'Custom'];
  let ytCount = 10;
  setCollectorDeps({
    store, presence,
    adapters: { cue: cueWatchAdapter(presence), youtube: youtubeAdapter({ reader: async () => ytCount, quota: memoryQuotaStore(), dailyLimit: 10_000, uploadUnits: 1600 }), twitch: twitchAdapter(null) },
    livePlatforms: async () => platforms,
    hasWatchPage: async () => true,
    push: (p) => pushed.push(p),
  });
  const t0 = 5_000_000;
  await presence.note('sess', CUE_WATCH, 'old-viewer', t0 - 10_000_000);
  await ensureViewerRun('sess', '507f1f77bcf86cd799439011', t0);
  check(await presence.unique('sess', CUE_WATCH) === 0, 'a new stream counts distinct viewers from zero');
  await presence.note('sess', CUE_WATCH, 'reg-a', t0 + 29_000);
  await presence.note('sess', CUE_WATCH, 'reg-b', t0 + 29_000);
  ytCount = 20;
  await tickNow('sess', t0 + 30_000);
  const snap = liveSnapshot('sess', t0 + 30_000);
  check(snap.live && snap.total === 2 + 10, 'live total: watch page now + YouTube last read (YouTube read once a minute)', snap);
  check(snap.dests.some((d) => d.key === 'custom' && d.status === 'unsupported'), 'custom server shown as not readable');
  check(pushed.length >= 2 && pushed[pushed.length - 1].sessionId === 'sess', 'pushed to the studio each tick');
  await tickNow('sess', t0 + 60_000);
  platforms = [];
  await tickNow('sess', t0 + 90_000);
  check(liveSnapshot('sess').live, 'one tick with nothing live is not an end');
  await tickNow('sess', t0 + 120_000);
  check(!liveSnapshot('sess').live, 'two ticks with nothing live end the stream');
  const row = [...store.rows.values()][0];
  const yt = row.dests.find((d) => d.key === 'youtube');
  const cue = row.dests.find((d) => d.key === CUE_WATCH);
  check(row.endedAt === t0 + 60_000, 'end = last time something was live', row.endedAt);
  check(row.readings.length === 0 && (yt?.points.length ?? 0) >= 2, 'full readings dropped, thinned points kept', { readings: row.readings.length, points: yt?.points });
  check(yt?.summary.peak === 20 && yt?.summary.avg === 15, 'YouTube peak and average', yt?.summary);
  check(cue?.summary.unique === 2 && cue?.summary.peak === 2, 'watch page distinct viewers and peak', cue?.summary);
  check(await presence.unique('sess', CUE_WATCH) === 0, 'presence hashes deleted with the recap');
  check(pushed[pushed.length - 1].live === false, 'studio told the stream ended');

  // A run left open by a process that went away is closed from its saved readings.
  const orphan = await store.create('gone', 'h', 0);
  await store.append(orphan, [{ d: 'youtube', at: 0, n: 5 }], [], 1000);
  await settleStale('gone', 10 * 60_000);
  const closed = store.rows.get(orphan);
  check(closed?.endedAt === 1000 && closed.dests[0]?.summary.peak === 5, 'stale run closed at its last reading', closed);
  stopAll();
}

async function main(): Promise<void> {
  maths();
  await adapters();
  await presenceCount();
  await collector();
  process.stdout.write(`\n${n - fail}/${n} passed\n`);
  process.exit(fail ? 1 : 0);
}

main().catch((e: unknown) => {
  process.stdout.write(`FAIL crashed ${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
  process.exit(1);
});
