import type { ISocialPost } from '../../models/SocialPost';
import { platformStatus } from './config';
import type { PlatformAdapter } from './adapters';
import { checkFacebook, checkInstagram } from './metaRules';
import { pollFacebook, pollInstagram, uploadFacebook, uploadInstagram } from './metaSteps';
import { RULES } from './platformLimits';
import type { PublishSource } from './sources';

/**
 * Instagram and Facebook Pages as publish adapters (one Meta app). The
 * fields and the file are checked by metaRules.ts (Reel length, shape and
 * size depend on the format, so they are not plain limits); upload hands
 * Meta a signed link and poll asks how far it got (metaSteps.ts).
 */

const facts = (src: PublishSource) => ({ aspect: src.aspect, durationSec: src.durationSec, size: src.size });
const short = (text: string | undefined, post: ISocialPost): string => (text || post.source.name).slice(0, 120);

/** An Instagram container lasts 24 hours, and may wait for room under the posting limit. */
const INSTAGRAM_POLL_FOR_MS = 23 * 3600_000;

export const instagram: PlatformAdapter = {
  id: 'instagram',
  name: 'Instagram',
  needs: 'video',
  rules: RULES.instagram,
  disclosure: { field: 'is_ai_generated', captionKey: null, docs: 'https://developers.facebook.com/documentation/instagram-platform/changelog (2026-06-22, AI Info Label)' },
  status: (cfg) => platformStatus(cfg, 'instagram'),
  build(input, ctx) {
    const c = checkInstagram(input, facts(ctx.src));
    return c.ok ? { ok: true, value: { doc: { instagram: c.value }, notes: c.notes }, notes: [] } : c;
  },
  upload: uploadInstagram,
  poll: pollInstagram,
  pollForMs: INSTAGRAM_POLL_FOR_MS,
  summary: (post) => ({ title: short(post.instagram?.caption, post), privacy: 'public', fields: post.instagram ? { ...post.instagram } : {} }),
};

export const facebook: PlatformAdapter = {
  id: 'facebook',
  name: 'Facebook',
  needs: 'video',
  rules: RULES.facebook,
  // Reels take is_ai_generated on the finish call; the Page /videos (feed) reference lists no AI field, so a feed video carries the line.
  disclosure: { field: 'is_ai_generated', onlyWhen: { key: 'format', value: 'reel' }, captionKey: 'description', docs: 'https://developers.facebook.com/documentation/video-api/guides/reels-publishing' },
  status: (cfg) => platformStatus(cfg, 'facebook'),
  build(input, ctx) {
    const c = checkFacebook(input, facts(ctx.src));
    return c.ok ? { ok: true, value: { doc: { facebook: c.value }, notes: c.notes }, notes: [] } : c;
  },
  upload: uploadFacebook,
  poll: pollFacebook,
  summary: (post) => ({ title: short(post.facebook?.title || post.facebook?.description, post), privacy: 'public', fields: post.facebook ? { ...post.facebook } : {} }),
};
