// Standalone check for the composer and scheduler rules: wall time in a time
// zone (DST both ways), queue posting times, each platform's file and text
// limits, and the platform adapter registry (fake adapters plug in; planned
// platforms say "not available yet"). No database, no network.
//
//   run (from backend/):  npx tsx src/services/social/__checks__/social-schedule.check.ts

import assert from 'node:assert/strict';
import { canonicalTimeZone, localInputToUtc, wallToUtc, zonedParts } from '../zonedTime';
import { checkSlots, MAX_SLOTS, nextFreeSlot, upcomingSlots } from '../slots';
import { hashtagCount, mediaProblems, RULES, textProblems } from '../platformLimits';
import { createRegistry, NotAvailableError, startDelayMs, type PlatformAdapter } from '../adapters';
import type { SocialConfig } from '../config';
import type { ISocialPost } from '../../../models/SocialPost';
import { check, done } from './stub';

const NY = 'America/New_York';
const iso = (ms: number): string => new Date(ms).toISOString();
const cfg: SocialConfig = {
  youtube: { clientId: 'id', clientSecret: 's', audited: false, dailyQuota: 10000, uploadUnits: 1600, metricsReserve: 3400 },
  tiktok: { clientId: '', clientSecret: '', audited: false },
  instagram: { clientId: '', clientSecret: '', audited: false },
  facebook: { clientId: '', clientSecret: '', audited: false },
  metaConfigId: '',
  linkedin: { clientId: '', clientSecret: '', audited: false, orgPosting: false, apiVersion: '202510' },
  x: { clientId: '', clientSecret: '', audited: false },
  twitch: { clientId: '', clientSecret: '', audited: false },
  publicApiUrl: '', frontendUrl: 'https://app.test',
};

function fake(id: string, setUp: boolean): PlatformAdapter {
  return {
    id, name: id.toUpperCase(), needs: 'video', disclosure: { field: null, captionKey: 'text', docs: 'fake' }, rules: { text: [{ key: 'text', label: 'Text', max: 10 }], media: { maxBytes: 100, maxDurationSec: 60, minDurationSec: 1, aspects: ['9:16'] } },
    status: () => ({ setUp, audited: true, message: setUp ? '' : 'not set up', liveMessage: '', reviewNote: '' }),
    build: (input) => {
      const text = String((input as { text?: unknown } | undefined)?.text ?? '');
      const errors = textProblems([{ key: 'text', label: 'Text', max: 10 }], { text });
      return errors.length ? { ok: false, errors } : { ok: true, value: { doc: { [id]: { text } }, notes: [] }, notes: [] };
    },
    upload: async () => undefined,
    poll: async () => ({ state: 'published' }),
    summary: (p) => ({ title: p.source.name, privacy: 'public', fields: {} }),
  };
}

async function zones(): Promise<void> {
  await check('wall time to instant: Berlin winter, Kolkata half-hour offset', () => {
    assert.equal(iso(wallToUtc({ year: 2026, month: 12, day: 1, hour: 9, minute: 0 }, 'Europe/Berlin')), '2026-12-01T08:00:00.000Z');
    assert.equal(iso(wallToUtc({ year: 2026, month: 12, day: 1, hour: 9, minute: 0 }, 'Asia/Kolkata')), '2026-12-01T03:30:00.000Z');
    assert.equal(iso(localInputToUtc('2026-07-04T18:15', NY)), '2026-07-04T22:15:00.000Z');
  });
  await check('DST: a skipped time moves forward, a doubled time takes the first', () => {
    assert.equal(iso(wallToUtc({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, NY)), '2026-03-08T07:30:00.000Z');
    assert.equal(iso(wallToUtc({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, NY)), '2026-11-01T05:30:00.000Z');
    assert.equal(zonedParts(Date.UTC(2026, 10, 1, 6, 30), NY).hour, 1);
  });
  await check('bad input is not a time', () => {
    assert.ok(Number.isNaN(localInputToUtc('tomorrow', NY)));
    assert.ok(Number.isNaN(localInputToUtc('2026-12-01T09:00', 'Mars/Base')));
  });
}

async function slots(): Promise<void> {
  const tueThu = [{ day: 2, minute: 540 }, { day: 4, minute: 540 }];
  const mondayNoon = Date.UTC(2026, 10, 30, 17);
  await check('queue: next Tue 9:00 New York, then Thu when Tue is held', () => {
    assert.equal(iso(nextFreeSlot(tueThu, NY, mondayNoon, []) ?? 0), '2026-12-01T14:00:00.000Z');
    assert.equal(iso(nextFreeSlot(tueThu, NY, mondayNoon, [Date.UTC(2026, 11, 1, 14)]) ?? 0), '2026-12-03T14:00:00.000Z');
    assert.equal(nextFreeSlot([], NY, mondayNoon, []), null);
  });
  await check('queue: a slot under two minutes away is skipped', () => {
    const almost = Date.UTC(2026, 11, 1, 13, 59);
    assert.equal(iso(nextFreeSlot(tueThu, NY, almost, []) ?? 0), '2026-12-03T14:00:00.000Z');
  });
  await check('queue: times follow DST (9:00 stays 9:00 local)', () => {
    const list = upcomingSlots([{ day: 0, minute: 540 }], NY, Date.UTC(2026, 2, 1), 15);
    assert.deepEqual(list.map(iso), ['2026-03-01T14:00:00.000Z', '2026-03-08T13:00:00.000Z', '2026-03-15T13:00:00.000Z']);
  });
  await check('posting times are checked, deduped and sorted', () => {
    const c = checkSlots([{ day: 4, minute: 540 }, { day: 2, minute: 540 }, { day: 2, minute: 540 }], NY);
    assert.ok(c.ok);
    assert.deepEqual(c.ok && c.slots, [{ day: 2, minute: 540 }, { day: 4, minute: 540 }]);
    assert.equal(checkSlots([{ day: 7, minute: 0 }], NY).ok, false);
    assert.equal(checkSlots([{ day: 1, minute: 1440 }], NY).ok, false);
    assert.equal(checkSlots([], 'Nowhere/Land').ok, false);
    assert.equal(checkSlots(Array.from({ length: MAX_SLOTS + 1 }, (_, i) => ({ day: i % 7, minute: i })), NY).ok, false);
  });
}

async function limits(): Promise<void> {
  await check('TikTok: over 10 minutes, under 3 seconds and over 4 GB stop it; 16:9 is a note', () => {
    const m = RULES.tiktok.media;
    assert.match(mediaProblems('TikTok', m, { sizeBytes: 1e6, durationSec: 660, aspect: '9:16' }).errors[0], /up to 10 minutes/);
    assert.match(mediaProblems('TikTok', m, { sizeBytes: 1e6, durationSec: 2, aspect: '9:16' }).errors[0], /at least 3 seconds/);
    assert.match(mediaProblems('TikTok', m, { sizeBytes: 5 * 1024 ** 3, durationSec: 30, aspect: '9:16' }).errors[0], /up to 4 GB/);
    const wide = mediaProblems('TikTok', m, { sizeBytes: 1e6, durationSec: 30, aspect: '16:9' });
    assert.deepEqual(wide.errors, []);
    assert.match(wide.notes[0], /bars/);
  });
  await check('YouTube: 12 hours is the most, 15+ minutes gets the verification note', () => {
    const m = RULES.youtube.media;
    assert.equal(mediaProblems('YouTube', m, { sizeBytes: 1e9, durationSec: 13 * 3600, aspect: '16:9' }).errors.length, 1);
    const long = mediaProblems('YouTube', m, { sizeBytes: 1e9, durationSec: 20 * 60, aspect: '16:9' });
    assert.deepEqual(long.errors, []);
    assert.match(long.notes[0], /verified/);
  });
  await check('text: length, required and the 60-hashtag rule', () => {
    assert.equal(hashtagCount('#one two #three #4x a#b'), 3);
    const tags = Array.from({ length: 61 }, (_, i) => `#t${i}`).join(' ');
    assert.match(textProblems(RULES.youtube.text, { title: 'x', description: tags })[0], /60 hashtags/);
    assert.match(textProblems(RULES.youtube.text, { title: '', description: '' })[0], /title/);
    assert.match(textProblems(RULES.tiktok.text, { caption: 'a'.repeat(2201) })[0], /2,200/);
    assert.deepEqual(textProblems(RULES.tiktok.text, { caption: 'fine #ok' }), []);
  });
}

async function registry(): Promise<void> {
  await check('registry: fake adapters plug in, planned platforms are not available', () => {
    const reg = createRegistry([fake('youtube', true), fake('tiktok', false)]);
    const info = reg.info(cfg);
    assert.deepEqual(info.map((p) => `${p.id}:${p.state}`), ['youtube:ready', 'tiktok:not-set-up', 'instagram:not-available', 'facebook:not-available', 'linkedin:not-available', 'x:not-available']);
    assert.throws(() => reg.require('instagram'), (e: unknown) => e instanceof NotAvailableError && /Instagram is not available yet/.test(e.message));
    reg.register(fake('instagram', true));
    assert.equal(reg.info(cfg).find((p) => p.id === 'instagram')?.state, 'ready');
    const built = reg.require('instagram').build({ text: 'way too long text' }, { src: {} as never, at: null, cfg });
    assert.equal(built.ok, false);
  });
  await check('start delay: now, the chosen time, or 0 when the platform publishes it itself', () => {
    const now = Date.UTC(2026, 11, 1);
    const post = (at: number | null) => ({ scheduledAt: at === null ? null : new Date(at) }) as unknown as ISocialPost;
    assert.equal(startDelayMs(post(null), undefined, now), 0);
    assert.equal(startDelayMs(post(now + 5000), undefined, now), 5000);
    assert.equal(startDelayMs(post(now - 5000), undefined, now), 0);
    assert.equal(startDelayMs(post(now + 5000), { publishesItself: () => true }, now), 0);
  });
}

async function zoneNames(): Promise<void> {
  await check('zone names are stored in canonical form, and junk is refused', () => {
    assert.equal(canonicalTimeZone('america/new_york'), NY);
    assert.equal(canonicalTimeZone(NY), NY);
    assert.equal(canonicalTimeZone('Not/AZone'), null);
    assert.equal(canonicalTimeZone('x'.repeat(65)), null);
    const r = checkSlots([{ day: 2, minute: 540 }], 'AMERICA/NEW_YORK');
    assert.ok(r.ok && r.timeZone === NY);
  });
}

async function main(): Promise<void> {
  await zones();
  await zoneNames();
  await slots();
  await limits();
  await registry();
  done();
}

main().catch((error: unknown) => { process.stderr.write(`${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
