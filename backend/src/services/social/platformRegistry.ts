import type { ISocialPost } from '../../models/SocialPost';
import { platformStatus } from './config';
import { createRegistry, type BuildContext, type Built, type PlatformAdapter } from './adapters';
import { mediaProblems, RULES, textProblems, type PlatformRules } from './platformLimits';
import { checkTiktok, checkYoutube, youtubePublishAt, type Checked } from './postRules';
import { pollTiktok, pollYoutube, uploadTiktok, uploadYoutube } from './platformSteps';
import { facebook, instagram } from './metaAdapters';
import { linkedin, x } from './lxAdapters';
import { removeYoutube } from './platformRemove';
import { isShort } from './sources';

/**
 * The platforms this server can publish to: YouTube and TikTok here (real
 * APIs, platformSteps.ts), Instagram and Facebook (metaAdapters.ts), LinkedIn
 * and X (lxAdapters.ts). Another platform plugs in by registering an adapter
 * here; until then the composer lists it as "not available yet". Twitch is
 * connected for going live only and has no adapter.
 */

function withMedia(name: string, rules: PlatformRules, ctx: BuildContext, built: Built, fields: Record<string, unknown>): Checked<Built> {
  const media = mediaProblems(name, rules.media, { sizeBytes: ctx.src.size, durationSec: ctx.src.durationSec, aspect: ctx.src.aspect });
  const errors = [...media.errors, ...textProblems(rules.text.filter((r) => r.maxHashtags), fields)];
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { doc: built.doc, notes: [...built.notes, ...media.notes] }, notes: [] };
}

const youtube: PlatformAdapter = {
  id: 'youtube',
  name: 'YouTube',
  needs: 'video',
  rules: RULES.youtube,
  disclosure: { field: 'status.containsSyntheticMedia', captionKey: null, docs: 'https://developers.google.com/youtube/v3/docs/videos#status.containsSyntheticMedia' },
  status: (cfg) => platformStatus(cfg, 'youtube'),
  build(input, ctx) {
    const c = checkYoutube(input, ctx.cfg.youtube.audited);
    if (!c.ok) return c;
    // Caption tracks go with a long video export only (a clip or a Short has burned-in captions).
    if (c.value.captions?.length && (ctx.src.kind !== 'export' || isShort(ctx.src))) {
      delete c.value.captions;
      c.notes.push('Caption tracks are added to long videos only.');
    }
    const doc = { youtube: { ...c.value, publishAt: youtubePublishAt(c.value, ctx.cfg.youtube.audited, ctx.at) } };
    return withMedia('YouTube', RULES.youtube, ctx, { doc, notes: c.notes }, { ...c.value });
  },
  publishesItself: (post) => Boolean(post.youtube?.publishAt),
  // One daily quota for the whole Google project, checked before each upload and charged when it starts: fewer at once, so few start past it.
  maxParallelUploads: 8,
  upload: uploadYoutube,
  poll: pollYoutube,
  remove: removeYoutube,
  summary(post: ISocialPost) {
    const y = post.youtube;
    const fields: Record<string, unknown> = y ? { ...y } : {};
    delete fields.publishAt;
    return { title: y?.title ?? post.source.name, privacy: y?.privacy ?? 'private', fields };
  },
};

const tiktok: PlatformAdapter = {
  id: 'tiktok',
  name: 'TikTok',
  needs: 'video',
  rules: RULES.tiktok,
  // Inbox drafts take no post_info (upload-video reference): the creator turns the label on in the app.
  disclosure: { field: 'post_info.is_aigc', onlyWhen: { key: 'mode', value: 'direct' }, captionKey: null, docs: 'https://developers.tiktok.com/doc/content-posting-api-reference-direct-post' },
  status: (cfg) => platformStatus(cfg, 'tiktok'),
  build(input, ctx) {
    const c = checkTiktok(input, ctx.cfg.tiktok.audited);
    if (!c.ok) return c;
    const notes = c.value.mode === 'inbox' ? ['Goes to your TikTok inbox as a draft. Open TikTok to finish and post it.'] : [];
    return withMedia('TikTok', RULES.tiktok, ctx, { doc: { tiktok: c.value }, notes }, { ...c.value });
  },
  upload: uploadTiktok,
  poll: pollTiktok,
  summary(post: ISocialPost) {
    const t = post.tiktok;
    return { title: (t?.caption || post.source.name).slice(0, 120), privacy: t?.mode === 'inbox' ? 'draft' : t?.privacy ?? '', fields: t ? { ...t } : {} };
  },
};

export const platforms = createRegistry([youtube, tiktok, instagram, facebook, linkedin, x]);
