// Standalone check for the Publisher worker's decisions: which clips are
// drafted (score bar, platform length, never twice to one account, at most 3
// a run), when they go (posting times, quiet hours across midnight, daily and
// weekly caps per account, taken times), when autopilot may approve, the
// rule-based words, the fields each real platform adapter accepts, and the AI
// writer with a fake model (answer, and fallback to the rules on failure).
// No database, no network.
//
//   run (from backend/):  npx tsx src/services/publisher/__checks__/publisher-rules.check.ts

import type { SocialPlatform } from '../../social/types';
import assert from 'node:assert/strict';
import { autoVerdict, dayAndWeek, hashtagsFrom, inQuietHours, pickClips, placeTime, platformFields, ruleCopy, type ClipFacts } from '../rules';
import { RULES } from '../../social/platformLimits';
import type { SocialConfig } from '../../social/config';
import type { PublishSource } from '../../social/sources';
import { zonedParts, wallToUtc } from '../../social/zonedTime';
import type { LlmClient } from '../../llm/client';
import { check, done } from '../../social/__checks__/stub';

// The platform registry and the AI writer read config/env: give it check-only values first.
process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/opus-check-unused' /* never backend/.env's dev database; port 1 refuses any stray connect */;
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';

const TZ = 'Europe/Berlin';
const clip = (id: string, score: number, extra: Partial<ClipFacts> = {}): ClipFacts => ({ id, title: `Clip ${id}`, score, durationSec: 40, status: 'suggested', reasons: ['a strong hook', 'laughter'], hostMarked: false, ...extra });

async function main(): Promise<void> {
  const { platforms } = await import('../../social/platformRegistry');
  const { writeClipCopy } = await import('../copy');
  await check('picks the best clips above the bar, at most 3, never one already drafted', () => {
    const clips = [clip('a', 95), clip('b', 40), clip('c', 88), clip('d', 70), clip('e', 75), clip('f', 99, { kind: 'audiogram' }), clip('g', 90, { status: 'discarded' })];
    const r = pickClips(clips, { threshold: 60, media: RULES.tiktok.media, done: new Set(['c']), platform: 'TikTok' });
    assert.deepEqual(r.picks.map((p) => p.clip.id), ['a', 'e', 'd']);
    assert.ok(r.skips.some((s) => s.clip.id === 'c' && /never goes to the same account twice/.test(s.why)));
    assert.ok(r.skips.some((s) => s.clip.id === 'b' && /under your 60/.test(s.why)));
    assert.ok(!r.skips.some((s) => s.clip.id === 'f' || s.clip.id === 'g'), 'audiograms and discarded clips are not considered');
    assert.match(r.picks[0].why, /Scored 95 of 100, at or above your 60: a strong hook, laughter/);
  });

  await check('a clip too short or too long for the platform is skipped with the reason', () => {
    const r = pickClips([clip('s', 90, { durationSec: 2 }), clip('l', 90, { durationSec: 900 })], { threshold: 60, media: RULES.tiktok.media, done: new Set(), platform: 'TikTok' });
    assert.equal(r.picks.length, 0);
    assert.ok(r.skips.every((s) => /TikTok takes 3 s to 600 s/.test(s.why)));
  });

  await check('quiet hours wrap past midnight', () => {
    const q = { on: true, startMinute: 22 * 60, endMinute: 8 * 60 };
    assert.equal(inQuietHours(23 * 60, q), true);
    assert.equal(inQuietHours(7 * 60 + 59, q), true);
    assert.equal(inQuietHours(8 * 60, q), false);
    assert.equal(inQuietHours(12 * 60, q), false);
    assert.equal(inQuietHours(23 * 60, { ...q, on: false }), false);
  });

  // Monday 2026-12-07 06:00 Berlin; slots every day 07:00, 09:00 and 23:00.
  const now = wallToUtc({ year: 2026, month: 12, day: 7, hour: 6, minute: 0 }, TZ);
  const slots = [0, 1, 2, 3, 4, 5, 6].flatMap((day) => [{ day, minute: 7 * 60 }, { day, minute: 9 * 60 }, { day, minute: 23 * 60 }]);
  const base = { slots, timeZone: TZ, now, quiet: { on: true, startMinute: 22 * 60, endMinute: 8 * 60 }, taken: [] as number[], accountTimes: [] as number[], dailyCap: 1, weeklyCap: 5 };
  const local = (ms: number | null) => (ms === null ? null : zonedParts(ms, TZ));

  await check('the first time is outside quiet hours (07:00 and 23:00 are skipped)', () => {
    const p = placeTime(base);
    assert.ok(p.at !== null);
    assert.deepEqual([local(p.at)?.day, local(p.at)?.hour], [7, 9]);
    assert.match(p.why, /1 in quiet hours \(22:00-8:00\)/);
  });

  await check('a taken time is skipped; the daily cap moves it to the next day', () => {
    const nine = wallToUtc({ year: 2026, month: 12, day: 7, hour: 9, minute: 0 }, TZ);
    const taken = placeTime({ ...base, taken: [nine] });
    assert.deepEqual([local(taken.at)?.day, local(taken.at)?.hour], [8, 9], 'workspace time taken: next day 9:00 (cap 1 a day, 23:00 is quiet)');
    const capped = placeTime({ ...base, accountTimes: [wallToUtc({ year: 2026, month: 12, day: 7, hour: 13, minute: 0 }, TZ)] });
    assert.deepEqual([local(capped.at)?.day, local(capped.at)?.hour], [8, 9]);
    assert.match(capped.why, /over the cap of 1 a day, 5 a week/);
  });

  await check('the weekly cap (Monday to Sunday) pushes it to next week', () => {
    const week = [7, 8, 9].map((day) => wallToUtc({ year: 2026, month: 12, day, hour: 12, minute: 0 }, TZ));
    const p = placeTime({ ...base, weeklyCap: 3, dailyCap: 2, accountTimes: week });
    assert.deepEqual([local(p.at)?.month, local(p.at)?.day, local(p.at)?.hour], [12, 14, 9], 'Monday 14 Dec 9:00');
    assert.equal(dayAndWeek(wallToUtc({ year: 2026, month: 12, day: 13, hour: 23, minute: 0 }, TZ), TZ).week + 1, dayAndWeek(p.at as number, TZ).week);
  });

  await check('no posting times, or a cap of 0, places nothing and says why', () => {
    assert.equal(placeTime({ ...base, slots: [] }).at, null);
    assert.match(placeTime({ ...base, slots: [] }).why, /No posting times/);
    assert.equal(placeTime({ ...base, dailyCap: 0 }).at, null);
  });

  await check('autopilot approves only in auto mode, unpaused, platform ready, placed, at or above its bar', () => {
    const ok = { mode: 'auto', paused: false, score: 90, autoThreshold: 80, placed: true, ready: true };
    assert.equal(autoVerdict(ok).approve, true);
    assert.equal(autoVerdict({ ...ok, mode: 'drafts' }).approve, false);
    assert.equal(autoVerdict({ ...ok, paused: true }).approve, false);
    assert.equal(autoVerdict({ ...ok, ready: false }).approve, false);
    assert.equal(autoVerdict({ ...ok, placed: false }).approve, false);
    const under = autoVerdict({ ...ok, score: 79 });
    assert.equal(under.approve, false);
    assert.match(under.why, /under the autopilot bar of 80/);
  });

  await check('rule-based words: title, first sentence, hashtags from what was said', () => {
    const c = ruleCopy('Why podcasts fail', 'Most podcasts fail in the first month. Podcasts need consistency and editing, and editing takes time. Consistency wins.');
    assert.equal(c.title, 'Why podcasts fail');
    assert.equal(c.caption, 'Most podcasts fail in the first month.');
    assert.deepEqual(c.hashtags, ['#consistency', '#editing', '#podcasts'], 'most said first, ties in alphabetical order');
    assert.deepEqual(hashtagsFrom('the the the'), []);
  });

  const cfg: SocialConfig = {
    youtube: { clientId: 'id', clientSecret: 's', audited: false, dailyQuota: 10000, uploadUnits: 1600, metricsReserve: 3400 },
    tiktok: { clientId: 'k', clientSecret: 's', audited: false },
    instagram: { clientId: 'm', clientSecret: 's', audited: false }, facebook: { clientId: 'm', clientSecret: 's', audited: false }, metaConfigId: '',
    linkedin: { clientId: 'l', clientSecret: 's', audited: false, orgPosting: false, apiVersion: '202510' }, x: { clientId: 'x', clientSecret: 's', audited: false },
    twitch: { clientId: '', clientSecret: '', audited: false },
    publicApiUrl: '', frontendUrl: 'https://app.test',
  };
  const src: PublishSource = { kind: 'clip', id: '000000000000000000000001', projectId: undefined as never, recordingId: undefined as never, name: 'c', key: '', size: 2_000_000, contentType: 'video/mp4', durationSec: 40, aspect: '9:16', chapters: [], aiGenerated: false };

  await check('the drafted fields pass every real publish adapter in the registry, even from long words', () => {
    const long = { title: 'T'.repeat(300), caption: `${'word '.repeat(800)}<b> https://example.com/${'x'.repeat(40)}`, hashtags: ['#a', '#b'] };
    const ids = platforms.all().map((a) => a.id);
    assert.deepEqual(ids, ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x']);
    for (const id of ids) {
      const fields = platformFields(id, long, { madeForKids: false });
      const built = platforms.require(id).build(fields, { src, at: null, cfg, account: { platform: id as SocialPlatform, organizations: [], textLimit: 280 } });
      assert.ok(built.ok, `${id}: ${built.ok ? '' : built.errors.join(' ')}`);
    }
    const tt = platformFields('tiktok', long, { madeForKids: false }) as { mode: string };
    assert.equal(tt.mode, 'inbox', 'TikTok posts from the Publisher go to the inbox');
    assert.equal(platformFields('twitch', long, { madeForKids: false }), null, 'a platform without a publish adapter (Twitch is live only) gets no fields');
  });

  await check('the AI writer: answer used; failure or no key falls back to the rules', async () => {
    const answer = { title: 'A sharp title', caption: 'What it is about.', hashtags: ['podcast', '#Growth!', 'podcast'] };
    const fake = (fail: boolean): LlmClient => ({
      available: true,
      generateJson: async <T>() => { if (fail) throw new Error('overloaded'); return { value: answer as unknown as T, model: 'fake', inputTokens: 1, outputTokens: 1 }; },
    });
    const ai = await writeClipCopy(fake(false), 'u', { title: 'Clip', transcript: 'Hello there.' });
    assert.equal(ai.by, 'ai');
    assert.deepEqual(ai.copy.hashtags, ['#podcast', '#Growth']);
    const fb = await writeClipCopy(fake(true), 'u', { title: 'Clip', transcript: 'Hello there.' });
    assert.equal(fb.by, 'rules');
    assert.ok(fb.note);
    assert.equal((await writeClipCopy(null, 'u', { title: 'Clip', transcript: 'Hello.' })).by, 'rules');
  });

  done();
  // The platform registry's imports open queue connections; nothing else is left to wait for.
  process.exit(0);
}

main().catch((error: unknown) => { process.stderr.write(`${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
