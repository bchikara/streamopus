import { platformStatus } from './config';
import type { BuildContext, PlatformAdapter } from './adapters';
import { buildLxFields, lxPostTitle } from './lxPosts';
import { pollLinkedin, pollX, uploadLinkedin, uploadX } from './lxSteps';
import { RULES } from './platformLimits';
import { removeX } from './platformRemove';

/**
 * LinkedIn and X as publish adapters. Their rules depend on the account
 * (LinkedIn Company Pages it administers, X's post length), so the build
 * step needs the account (BuildContext.account); the file is checked by
 * lxRules.ts lxSourceProblem (MP4 only for LinkedIn).
 */

function build(platform: 'linkedin' | 'x', input: unknown, ctx: BuildContext) {
  const acc = { platform, organizations: ctx.account?.organizations ?? [], textLimit: ctx.account?.textLimit };
  const c = buildLxFields(acc, { [platform]: input }, ctx.src, ctx.cfg);
  return c.ok ? { ok: true as const, value: { doc: { ...c.value }, notes: c.notes }, notes: [] } : c;
}

export const linkedin: PlatformAdapter = {
  id: 'linkedin',
  name: 'LinkedIn',
  needs: 'video',
  rules: RULES.linkedin,
  // The Posts API has no AI field (li-lms-2026-11); LinkedIn labels only files with C2PA Content Credentials.
  disclosure: { field: null, captionKey: 'commentary', docs: 'https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api' },
  status: (cfg) => platformStatus(cfg, 'linkedin'),
  build: (input, ctx) => build('linkedin', input, ctx),
  upload: uploadLinkedin,
  poll: pollLinkedin,
  summary: (post) => ({ title: lxPostTitle(post), privacy: 'public', fields: post.linkedin ? { ...post.linkedin } : {} }),
};

export const x: PlatformAdapter = {
  id: 'x',
  name: 'X',
  needs: 'video',
  rules: RULES.x,
  disclosure: { field: 'made_with_ai', captionKey: null, docs: 'https://docs.x.com/x-api/posts/create-post' },
  status: (cfg) => platformStatus(cfg, 'x'),
  build: (input, ctx) => build('x', input, ctx),
  upload: uploadX,
  poll: pollX,
  remove: removeX,
  summary: (post) => ({ title: lxPostTitle(post), privacy: 'public', fields: post.x ? { ...post.x } : {} }),
};
