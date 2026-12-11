// Run: npx tsx src/utils/__checks__/best-time.check.ts
// Best times to post (utils/bestTimeRules.ts): fewer than MIN_POSTS posts with results gives the
// typical times, labelled 'typical'; enough posts gives the workspace's own slots, best first, with
// the slot where posts reached furthest on top; platforms are scored apart (a big YouTube week does
// not lift TikTok); a slot needs 2 posts; weekday and hour are read in the workspace's zone; reach
// falls back from views to impressions to likes + comments + shares; the next occurrence is on the
// hour, in the future, in the zone.
import { MIN_POSTS, TYPICAL, bestForPlatform, nextOccurrence, percentiles, reachOf, slotOf, type PostSample } from '../bestTimeRules';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => { if (!ok) failed++; process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`); };

// 2026-12-07 is a Monday.
const at = (day: number, hour: number, week = 0) => new Date(Date.UTC(2026, 11, 7 + day - week * 7, hour, 0, 0));
const post = (platform: string, day: number, hour: number, views: number, week = 0): PostSample => ({ platform, publishedAt: at(day, hour, week), latest: { views } });

const few = Array.from({ length: MIN_POSTS - 1 }, (_, i) => post('youtube', 2, 18, 1000 + i, i));
const typical = bestForPlatform('youtube', few, 'UTC');
t('too few posts: typical times, labelled typical', typical.source === 'typical' && typical.posts === MIN_POSTS - 1 && typical.slots.length === TYPICAL.youtube.length);

const many: PostSample[] = [
  ...[0, 1, 2, 3].map((w) => post('youtube', 2, 18, 9000 + w, w)), // Wednesday 18:00: the big ones
  ...[0, 1, 2].map((w) => post('youtube', 0, 9, 100 + w, w)), // Monday 9:00: small
  ...[0, 1].map((w) => post('youtube', 4, 12, 2000 + w, w)), // Friday 12:00: middle
  post('youtube', 6, 20, 99999), // one-off Sunday: never a slot alone
  ...Array.from({ length: 10 }, (_, i) => post('tiktok', 1, 19, 5 + i, i)),
];
const yt = bestForPlatform('youtube', many, 'UTC');
t('enough posts: own times', yt.source === 'yours' && yt.posts === 10);
t('the slot that reached furthest is first', yt.slots[0].day === 2 && yt.slots[0].hour === 18 && yt.slots[0].posts === 4, JSON.stringify(yt.slots));
t('a slot needs two posts', !yt.slots.some((s) => s.day === 6));
t('slots are best first', yt.slots.every((s, i) => i === 0 || yt.slots[i - 1].score >= s.score));
const tk = bestForPlatform('tiktok', many, 'UTC');
t('platforms are scored apart', tk.source === 'yours' && tk.slots[0].day === 1 && tk.slots[0].hour === 19);
t('weekday and hour in the workspace zone', JSON.stringify(slotOf(at(2, 3), 'America/New_York')) === JSON.stringify({ day: 1, hour: 22 }));
const ny = bestForPlatform('youtube', many, 'America/New_York');
t('the same posts read in another zone move their slot', ny.slots[0].day === 2 && ny.slots[0].hour === 13, JSON.stringify(ny.slots[0]));
t('reach: views, then impressions, then engagement', reachOf({ views: 5, impressions: 9 }) === 5 && reachOf({ impressions: 9 }) === 9 && reachOf({ likes: 2, comments: 1, shares: 1 }) === 4 && reachOf({}) === null && reachOf(null) === null);
t('percentiles share ties', JSON.stringify(percentiles([1, 2, 2, 3])) === JSON.stringify([0, 0.5, 0.5, 1]));
t('posts without results are not counted', bestForPlatform('x', Array.from({ length: 20 }, (_, i) => ({ platform: 'x', publishedAt: at(1, 9, i), latest: null })), 'UTC').source === 'typical');

const now = Date.UTC(2026, 11, 7, 10, 15); // Monday 10:15 UTC
const next = nextOccurrence([{ day: 2, hour: 18 }], 'UTC', now);
t('next occurrence: the coming Wednesday 18:00', next === Date.UTC(2026, 11, 9, 18, 0), next ? new Date(next).toISOString() : 'null');
const soon = nextOccurrence([{ day: 0, hour: 10 }], 'UTC', now);
t('a slot already passed today goes to next week', soon === Date.UTC(2026, 11, 14, 10, 0), soon ? new Date(soon).toISOString() : 'null');
const kolkata = nextOccurrence([{ day: 0, hour: 18 }], 'Asia/Kolkata', now);
t('half-hour zones land on their own hour', kolkata === Date.UTC(2026, 11, 7, 12, 30), kolkata ? new Date(kolkata).toISOString() : 'null');
t('no slots, no time', nextOccurrence([], 'UTC', now) === null);

process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
process.exit(failed ? 1 : 0);
