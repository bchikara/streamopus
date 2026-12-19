// Standalone check for the AI label on published posts (aiDisclosure.ts), with
// the real adapters and stubbed fetch (no network, no database).
//
//   run (from backend/):  npx tsx src/services/social/__checks__/ai-disclosure.check.ts
//
// Asserts: every registered publish adapter declares how it takes the label
// (its API field or the caption line, with a docs link); the rule per
// platform (an AI-made source is labelled whatever the client sent; a
// caption line is added once, may be reworded, comes back when removed; a
// TikTok draft gets the in-app note; an ordinary source is unchanged unless
// the person asks for the field); and each platform's request carries the
// field: YouTube status.containsSyntheticMedia, TikTok post_info.is_aigc,
// Instagram is_ai_generated, a Facebook Reel's is_ai_generated on finish,
// X made_with_ai, LinkedIn's commentary with the line. Ordinary posts send none.

import assert from 'node:assert/strict';
import { platforms } from '../platformRegistry';
import { AI_LINE, applyDisclosure, disclosureHow, markBuilt, saysAiMade, TIKTOK_INBOX_NOTE, withAiLine } from '../aiDisclosure';
import { insertBody, type VideoMeta } from '../youtubeUpload';
import { initUpload, TT_API } from '../tiktokApi';
import { fbReel, fbVideoFromUrl, igCreateContainer } from '../metaPublish';
import { createTweet } from '../xApi';
import { createPost } from '../linkedinApi';
import type { SocialConfig } from '../config';
import type { PublishSource } from '../sources';
import { check, done, stubHttp } from './stub';

const cfg: SocialConfig = {
  youtube: { clientId: 'y', clientSecret: 's', audited: true, dailyQuota: 10000, uploadUnits: 1600, metricsReserve: 3400 },
  tiktok: { clientId: 't', clientSecret: 's', audited: true },
  instagram: { clientId: 'm', clientSecret: 's', audited: false }, facebook: { clientId: 'm', clientSecret: 's', audited: false }, metaConfigId: '',
  linkedin: { clientId: 'l', clientSecret: 's', audited: true, orgPosting: false, apiVersion: '202510' }, x: { clientId: 'x', clientSecret: 's', audited: true },
  twitch: { clientId: '', clientSecret: '', audited: false }, publicApiUrl: '', frontendUrl: 'https://app.test',
};
const src = (aiGenerated: boolean): PublishSource => ({
  kind: 'clip', id: '000000000000000000000001', projectId: undefined as never, recordingId: undefined as never, name: 'Avatar clip', key: 'k',
  size: 2_000_000, contentType: 'video/mp4', durationSec: 40, aspect: '9:16', chapters: [], aiGenerated,
});
const acct = (platform: string) => ({ platform, organizations: [], textLimit: 280 }) as never;

/** What posts.ts buildFields does: the rule, the adapter's own check, the label put back. */
function built(platform: string, input: Record<string, unknown>, ai: boolean): { doc: Record<string, unknown>; fields: Record<string, unknown>; how: string | null; notes: string[] } {
  const a = platforms.require(platform);
  const d = applyDisclosure(a.disclosure, input, ai);
  const c = a.build(d.input, { src: src(ai), at: null, cfg, account: acct(platform) });
  if (!c.ok) throw new Error(`${platform}: ${c.errors.join(' ')}`);
  const doc = markBuilt(c.value.doc, platform, d.disclosure);
  return { doc, fields: doc[platform] as Record<string, unknown>, how: d.disclosure?.how ?? null, notes: d.notes };
}

const INPUT: Record<string, Record<string, unknown>> = {
  youtube: { title: 'Avatar', description: 'Hello', madeForKids: false, privacy: 'private' },
  tiktok: { caption: 'Hi', mode: 'direct', privacy: 'SELF_ONLY' },
  instagram: { caption: 'Hi' },
  facebook: { format: 'reel', description: 'Hi' },
  linkedin: { commentary: 'New video', author: 'member' },
  x: { text: 'New video' },
};

async function declarations(): Promise<void> {
  await check('every registered adapter declares how it takes the AI label', () => {
    const want: Record<string, [string | null, string | null]> = {
      youtube: ['status.containsSyntheticMedia', null], tiktok: ['post_info.is_aigc', null], instagram: ['is_ai_generated', null],
      facebook: ['is_ai_generated', 'description'], linkedin: [null, 'commentary'], x: ['made_with_ai', null],
    };
    assert.deepEqual(platforms.all().map((a) => a.id).sort(), Object.keys(want).sort());
    for (const a of platforms.all()) {
      assert.ok(a.disclosure, `${a.id} declares disclosure`);
      assert.deepEqual([a.disclosure.field, a.disclosure.captionKey], want[a.id], a.id);
      assert.ok(a.disclosure.field || a.disclosure.captionKey || a.disclosure.onlyWhen, `${a.id}: a field, a caption, or a condition`);
      assert.match(a.disclosure.docs, /^https:\/\//, `${a.id} names its docs`);
    }
    assert.deepEqual(platforms.require('tiktok').disclosure.onlyWhen, { key: 'mode', value: 'direct' });
    assert.deepEqual(platforms.require('facebook').disclosure.onlyWhen, { key: 'format', value: 'reel' });
  });

  await check('the composer is told each platform\'s label', () => {
    const info = platforms.info(cfg);
    assert.deepEqual(info.find((p) => p.id === 'linkedin')?.disclosure, { field: null, captionKey: 'commentary' });
    assert.deepEqual(info.find((p) => p.id === 'facebook')?.disclosure, { field: 'is_ai_generated', captionKey: 'description', onlyWhen: { key: 'format', value: 'reel' } });
    assert.ok(info.filter((p) => p.state !== 'not-available').every((p) => p.disclosure));
  });
}

async function rules(): Promise<void> {
  await check('AI source: every field platform is labelled, locked on even when the client says no', () => {
    for (const p of ['youtube', 'tiktok', 'instagram', 'facebook', 'x']) {
      const r = built(p, { ...INPUT[p], aiGenerated: false }, true);
      assert.equal(r.how, 'field', p);
      assert.equal(r.fields.aiGenerated, true, `${p} carries the label`);
    }
  });

  await check('AI source on a platform without a field: the line is added, once', () => {
    const li = built('linkedin', INPUT.linkedin, true);
    assert.equal(li.how, 'caption');
    assert.equal(li.fields.commentary, `New video\n\n${AI_LINE}`);
    assert.equal(li.fields.aiGenerated, undefined);
    assert.equal(built('linkedin', { ...INPUT.linkedin, commentary: li.fields.commentary }, true).fields.commentary, li.fields.commentary, 'not twice');
    assert.equal(built('linkedin', { ...INPUT.linkedin, commentary: '' }, true).fields.commentary, AI_LINE, 'empty words get the line alone');
  });

  await check('the line can be reworded but not removed', () => {
    assert.equal(built('linkedin', { ...INPUT.linkedin, commentary: 'This is an AI-generated video of me.' }, true).fields.commentary, 'This is an AI-generated video of me.');
    assert.equal(built('linkedin', { ...INPUT.linkedin, commentary: 'Created with AI, voiced by me' }, true).fields.commentary, 'Created with AI, voiced by me');
    assert.equal(built('linkedin', { ...INPUT.linkedin, commentary: 'My new video' }, true).fields.commentary, `My new video\n\n${AI_LINE}`, 'removed: back again');
    assert.equal(saysAiMade('AI tips for creators'), false, 'mentioning AI is not saying it is AI-made');
    assert.equal(saysAiMade('Said with a smile'), false);
    assert.equal(withAiLine('Made with an AI avatar'), 'Made with an AI avatar');
  });

  await check('Facebook: a Reel takes the field, a feed video the line', () => {
    assert.equal(built('facebook', INPUT.facebook, true).how, 'field');
    const video = built('facebook', { format: 'video', title: 'T', description: 'About it' }, true);
    assert.equal(video.how, 'caption');
    assert.equal(video.fields.description, `About it\n\n${AI_LINE}`);
    assert.equal(video.fields.aiGenerated, undefined);
  });

  await check('TikTok: direct post takes the field, an inbox draft gets the in-app note', () => {
    const inbox = built('tiktok', { caption: 'Hi', mode: 'inbox' }, true);
    assert.equal(inbox.how, 'in-app');
    assert.deepEqual(inbox.notes, [TIKTOK_INBOX_NOTE]);
    assert.equal(inbox.fields.aiGenerated, undefined);
    assert.equal(disclosureHow(platforms.require('tiktok').disclosure, { mode: 'direct' }), 'field');
  });

  await check('ordinary source: nothing changes unless the person asks for the field', () => {
    for (const p of Object.keys(INPUT)) {
      const r = built(p, INPUT[p], false);
      assert.equal(r.how, null, p);
      assert.equal(r.fields.aiGenerated, undefined, p);
    }
    assert.equal(built('linkedin', INPUT.linkedin, false).fields.commentary, 'New video', 'no line');
    assert.equal(built('youtube', { ...INPUT.youtube, aiGenerated: true }, false).fields.aiGenerated, true, 'asked: YouTube field on');
    assert.equal(built('linkedin', { ...INPUT.linkedin, aiGenerated: true }, false).fields.commentary, 'New video', 'asking cannot add a line');
  });
}

const META: VideoMeta = { title: 'Avatar', description: '', tags: [], categoryId: '22', privacy: 'private', madeForKids: false };
const jsonOf = (body: string): Record<string, unknown> => JSON.parse(body) as Record<string, unknown>;

async function requests(): Promise<void> {
  await check('YouTube: status.containsSyntheticMedia only when labelled', () => {
    assert.equal((insertBody({ ...META, aiGenerated: true }) as { status: Record<string, unknown> }).status.containsSyntheticMedia, true);
    assert.equal('containsSyntheticMedia' in (insertBody(META) as { status: Record<string, unknown> }).status, false);
  });

  await check('TikTok: post_info.is_aigc on a direct post', async () => {
    const s = stubHttp([{ status: 200, json: { data: { publish_id: 'p1', upload_url: 'https://up/1' }, error: { code: 'ok' } } }, { status: 200, json: { data: { publish_id: 'p2', upload_url: 'https://up/2' }, error: { code: 'ok' } } }]);
    const direct = { caption: 'Hi', privacy: 'SELF_ONLY', disableComment: false, disableDuet: false, disableStitch: false };
    await initUpload(s.http, 'tok', 1_000_000, { ...direct, aiGenerated: true });
    await initUpload(s.http, 'tok', 1_000_000, direct);
    assert.equal(s.sent[0].url, `${TT_API}/post/publish/video/init/`);
    assert.equal((jsonOf(s.sent[0].body).post_info as Record<string, unknown>).is_aigc, true);
    assert.equal('is_aigc' in (jsonOf(s.sent[1].body).post_info as Record<string, unknown>), false);
  });

  await check('Instagram: is_ai_generated on the container', async () => {
    const s = stubHttp([{ status: 200, json: { id: 'c1' } }, { status: 200, json: { id: 'c2' } }]);
    await igCreateContainer(s.http, 'tok', 'ig1', { videoUrl: 'https://r2.test/v.mp4', caption: 'Hi', shareToFeed: true, aiGenerated: true });
    await igCreateContainer(s.http, 'tok', 'ig1', { videoUrl: 'https://r2.test/v.mp4', caption: 'Hi', shareToFeed: true });
    assert.equal(new URLSearchParams(s.sent[0].body).get('is_ai_generated'), 'true');
    assert.equal(new URLSearchParams(s.sent[1].body).get('is_ai_generated'), null);
  });

  await check('Facebook: is_ai_generated on the Reel finish call; the feed video sends the line in its description', async () => {
    const reel = () => [{ status: 200, json: { video_id: 'r1', upload_url: 'https://rupload.test/r1' } }, { status: 200, json: { success: true } }, { status: 200, json: { success: true } }];
    const s = stubHttp([...reel(), ...reel(), { status: 200, json: { id: 'v1' } }]);
    await fbReel(s.http, 'tok', 'pg1', { fileUrl: 'https://r2.test/v.mp4', description: 'Hi', aiGenerated: true });
    await fbReel(s.http, 'tok', 'pg1', { fileUrl: 'https://r2.test/v.mp4', description: 'Hi' });
    await fbVideoFromUrl(s.http, 'tok', 'pg1', { fileUrl: 'https://r2.test/v.mp4', title: 'T', description: `About it\n\n${AI_LINE}` });
    assert.equal(new URL(s.sent[2].url).searchParams.get('upload_phase'), 'finish');
    assert.equal(new URL(s.sent[2].url).searchParams.get('is_ai_generated'), 'true');
    assert.equal(new URL(s.sent[5].url).searchParams.get('is_ai_generated'), null);
    assert.equal(new URLSearchParams(s.sent[6].body).get('description'), `About it\n\n${AI_LINE}`);
    assert.equal(new URLSearchParams(s.sent[6].body).get('is_ai_generated'), null);
  });

  await check('X: made_with_ai on the post with the video, never on thread replies', async () => {
    const s = stubHttp([{ status: 201, json: { data: { id: 't1' } } }, { status: 201, json: { data: { id: 't2' } } }, { status: 201, json: { data: { id: 't3' } } }]);
    await createTweet(s.http, 'tok', { text: 'Hi', mediaId: 'm1', madeWithAi: true });
    await createTweet(s.http, 'tok', { text: 'Hi', mediaId: 'm2' });
    await createTweet(s.http, 'tok', { text: 'Part two', replyTo: 't1', madeWithAi: true });
    assert.equal(jsonOf(s.sent[0].body).made_with_ai, true);
    assert.equal('made_with_ai' in jsonOf(s.sent[1].body), false);
    assert.equal('made_with_ai' in jsonOf(s.sent[2].body), false);
  });

  await check('LinkedIn: no field; the commentary carries the line', async () => {
    const s = stubHttp([{ status: 201, headers: { 'x-restli-id': 'urn:li:share:1' } }]);
    const fields = built('linkedin', INPUT.linkedin, true).fields as { commentary: string; title: string };
    await createPost(s.http, 'tok', '202510', { author: 'urn:li:person:p', commentary: fields.commentary, video: 'urn:li:video:V', title: fields.title });
    const body = jsonOf(s.sent[0].body);
    assert.match(String(body.commentary), /Made with an AI avatar$/);
    assert.equal(JSON.stringify(body).includes('ai_generated'), false);
  });
}

async function main(): Promise<void> {
  await declarations();
  await rules();
  await requests();
  done();
  // The platform registry's imports open queue connections; nothing else is left to wait for.
  process.exit(0);
}

main().catch((error: unknown) => { process.stderr.write(`${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
