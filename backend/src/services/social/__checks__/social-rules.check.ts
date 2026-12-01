// Standalone check for publishing rules: privacy gated by the audit flags,
// required fields, schedule times and the "not set up" state. No database,
// no network.
//
//   run (from backend/):  npx tsx src/services/social/__checks__/social-rules.check.ts

import assert from 'node:assert/strict';
import { checkSchedule, checkTiktok, checkYoutube, tagsLength, withChapters, youtubePublishAt } from '../postRules';
import { isSetUp, notSetUpMessage, platformStatus, redirectUri, type SocialConfig } from '../config';
import { check, done } from './stub';

const NOW = Date.UTC(2026, 10, 27, 12);
const YT = { title: 'Episode 12', description: 'About', tags: ['talk', 'podcast'], categoryId: '27', privacy: 'public', madeForKids: false };

function cfg(over: Partial<{ yt: string; tt: string; ytAudited: boolean }> = {}): SocialConfig {
  return {
    youtube: { clientId: over.yt ?? '', clientSecret: over.yt ? 's' : '', audited: over.ytAudited ?? false, dailyQuota: 10000, uploadUnits: 1600, metricsReserve: 3400 },
    tiktok: { clientId: over.tt ?? '', clientSecret: over.tt ? 's' : '', audited: false },
    instagram: { clientId: '', clientSecret: '', audited: false },
    facebook: { clientId: '', clientSecret: '', audited: false },
    metaConfigId: '',
    linkedin: { clientId: '', clientSecret: '', audited: true, orgPosting: false, apiVersion: '202510' },
    x: { clientId: '', clientSecret: '', audited: true },
    twitch: { clientId: '', clientSecret: '', audited: true },
    publicApiUrl: '', frontendUrl: 'https://app.test',
  };
}

async function main(): Promise<void> {
  await check('YouTube unaudited: always private, with a note', () => {
    const r = checkYoutube(YT, false);
    assert.ok(r.ok);
    assert.equal(r.ok && r.value.privacy, 'private');
    assert.match(r.ok ? r.notes[0] : '', /private/);
    const u = checkYoutube({ ...YT, privacy: 'unlisted' }, false);
    assert.equal(u.ok && u.value.privacy, 'private');
  });

  await check('YouTube audited: the chosen privacy; default private', () => {
    const r = checkYoutube(YT, true);
    assert.equal(r.ok && r.value.privacy, 'public');
    assert.deepEqual(r.ok && r.notes, []);
    const d = checkYoutube({ ...YT, privacy: undefined }, true);
    assert.equal(d.ok && d.value.privacy, 'private');
  });

  await check('YouTube: made for kids is required, title limits, tags, category', () => {
    const r = checkYoutube({ ...YT, madeForKids: undefined }, true);
    assert.equal(r.ok, false);
    assert.match(r.ok ? '' : r.errors.join(' '), /made for kids/);
    assert.equal(checkYoutube({ ...YT, title: '' }, true).ok, false);
    assert.equal(checkYoutube({ ...YT, title: 'x'.repeat(101) }, true).ok, false);
    assert.equal(checkYoutube({ ...YT, title: 'a <b>' }, true).ok, false);
    const tags = checkYoutube({ ...YT, tags: '#talk, talk, long tag' }, true);
    assert.deepEqual(tags.ok && tags.value.tags, ['talk', 'long tag']);
    assert.equal(tagsLength(['long tag', 'a']), 10 + 1 + 1);
    const cat = checkYoutube({ ...YT, categoryId: '999' }, true);
    assert.equal(cat.ok && cat.value.categoryId, '22');
  });

  await check('YouTube publishAt only for an audited public post in the future', () => {
    const later = new Date(NOW + 86_400_000);
    assert.equal(youtubePublishAt({ privacy: 'public' }, true, later, NOW), later.toISOString());
    assert.equal(youtubePublishAt({ privacy: 'public' }, false, later, NOW), undefined);
    assert.equal(youtubePublishAt({ privacy: 'private' }, true, later, NOW), undefined);
    assert.equal(youtubePublishAt({ privacy: 'public' }, true, new Date(NOW + 60_000), NOW), undefined, 'too soon: Cue uploads at the time instead');
    assert.equal(youtubePublishAt({ privacy: 'public' }, true, null, NOW), undefined);
  });

  await check('TikTok unaudited: inbox draft by default; direct only as Only me', () => {
    const d = checkTiktok({ caption: 'hi' }, false);
    assert.equal(d.ok && d.value.mode, 'inbox');
    assert.equal(d.ok && d.value.privacy, '');
    const self = checkTiktok({ caption: 'hi', mode: 'direct' }, false);
    assert.equal(self.ok && self.value.privacy, 'SELF_ONLY');
    const pub = checkTiktok({ caption: 'hi', mode: 'direct', privacy: 'PUBLIC_TO_EVERYONE' }, false);
    assert.equal(pub.ok, false);
    assert.match(pub.ok ? '' : pub.errors[0], /Only me/);
  });

  await check('TikTok audited: direct needs a privacy choice from the creator options', () => {
    assert.equal(checkTiktok({ caption: 'hi', mode: 'direct' }, true).ok, false, 'no default privacy');
    const ok = checkTiktok({ caption: 'hi', mode: 'direct', privacy: 'PUBLIC_TO_EVERYONE', disableDuet: true }, true, ['PUBLIC_TO_EVERYONE', 'SELF_ONLY']);
    assert.equal(ok.ok && ok.value.privacy, 'PUBLIC_TO_EVERYONE');
    assert.equal(ok.ok && ok.value.disableDuet, true);
    assert.equal(checkTiktok({ caption: 'hi', mode: 'direct', privacy: 'FOLLOWER_OF_CREATOR' }, true, ['SELF_ONLY']).ok, false);
    assert.equal(checkTiktok({ caption: 'x'.repeat(2201) }, true).ok, false);
  });

  await check('schedule times', () => {
    assert.deepEqual(checkSchedule(undefined, NOW), { ok: true, at: null });
    const at = checkSchedule(new Date(NOW + 3600_000).toISOString(), NOW);
    assert.equal(at.ok && at.at?.getTime(), NOW + 3600_000);
    assert.equal(checkSchedule(new Date(NOW - 3600_000).toISOString(), NOW).ok, false);
    assert.equal(checkSchedule('soon', NOW).ok, false);
    assert.equal(checkSchedule(new Date(NOW + 400 * 86_400_000).toISOString(), NOW).ok, false);
  });

  await check('not set up without client id and secret', () => {
    const none = cfg();
    assert.equal(isSetUp(none, 'youtube'), false);
    assert.equal(isSetUp(none, 'tiktok'), false);
    assert.equal(notSetUpMessage('youtube'), 'Publishing to YouTube is not set up on this server yet.');
    const s = platformStatus(none, 'youtube');
    assert.deepEqual([s.setUp, s.message], [false, 'Publishing to YouTube is not set up on this server yet.']);
    assert.equal(platformStatus(none, 'tiktok').message, 'Publishing to TikTok is not set up on this server yet.');
    const set = cfg({ yt: 'id', ytAudited: true });
    assert.deepEqual([platformStatus(set, 'youtube').setUp, platformStatus(set, 'youtube').message, platformStatus(set, 'youtube').reviewNote], [true, '', '']);
    assert.match(platformStatus(cfg({ yt: 'id' }), 'youtube').reviewNote, /private until YouTube approves/);
    assert.match(platformStatus(cfg({ tt: 'k' }), 'tiktok').reviewNote, /drafts/);
  });

  await check('redirect URI', () => {
    assert.equal(redirectUri(cfg(), 'youtube', 'https://localhost:8000/'), 'https://localhost:8000/api/social/oauth/youtube/callback');
    assert.equal(redirectUri({ ...cfg(), publicApiUrl: 'https://api.cue.test' }, 'tiktok', 'http://ignored'), 'https://api.cue.test/api/social/oauth/tiktok/callback');
  });

  await check('chapters added to the description once', () => {
    const text = '0:00 Intro\n2:10 Guest\n9:45 Wrap';
    const d = withChapters('About the show', text);
    assert.equal(d, `About the show\n\nChapters\n${text}`);
    assert.equal(withChapters(d, text), d);
    assert.equal(withChapters('x'.repeat(4990), text), 'x'.repeat(4990), 'no room: left as is');
  });

  done();
}

main().catch((error: unknown) => { process.stderr.write(`${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
