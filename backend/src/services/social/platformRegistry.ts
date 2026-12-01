import type { ISocialPost } from '../../models/SocialPost';
import { platformStatus } from './config';
import { createRegistry, type BuildContext, type Built, type PlatformAdapter } from './adapters';
import { mediaProblems, RULES, textProblems, type PlatformRules } from './platformLimits';
import { checkTiktok, checkYoutube, youtubePublishAt, type Checked } from './postRules';
import { pollPost, uploadTiktok, uploadYoutube } from './platformSteps';

/**
 * The platforms this server can publish to. YouTube and TikTok are built in
 * (real APIs, platformSteps.ts). Another platform plugs in with
 * `platforms.register(adapter)` here; until then the composer lists it as
 * "not available yet".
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
  status: (cfg) => platformStatus(cfg, 'youtube'),
  build(input, ctx) {
    const c = checkYoutube(input, ctx.cfg.youtube.audited);
    if (!c.ok) return c;
    const doc = { youtube: { ...c.value, publishAt: youtubePublishAt(c.value, ctx.cfg.youtube.audited, ctx.at) } };
    return withMedia('YouTube', RULES.youtube, ctx, { doc, notes: c.notes }, { ...c.value });
  },
  publishesItself: (post) => Boolean(post.youtube?.publishAt),
  upload: uploadYoutube,
  poll: pollPost,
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
  status: (cfg) => platformStatus(cfg, 'tiktok'),
  build(input, ctx) {
    const c = checkTiktok(input, ctx.cfg.tiktok.audited);
    if (!c.ok) return c;
    const notes = c.value.mode === 'inbox' ? ['Goes to your TikTok inbox as a draft. Open TikTok to finish and post it.'] : [];
    return withMedia('TikTok', RULES.tiktok, ctx, { doc: { tiktok: c.value }, notes }, { ...c.value });
  },
  upload: uploadTiktok,
  poll: pollPost,
  summary(post: ISocialPost) {
    const t = post.tiktok;
    return { title: (t?.caption || post.source.name).slice(0, 120), privacy: t?.mode === 'inbox' ? 'draft' : t?.privacy ?? '', fields: t ? { ...t } : {} };
  },
};

export const platforms = createRegistry([youtube, tiktok]);
