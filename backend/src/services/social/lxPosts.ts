import { MetadataDraft } from '../../models/MetadataDraft';
import type { ISocialAccount } from '../../models/SocialAccount';
import type { ISocialPost } from '../../models/SocialPost';
import type { SocialConfig } from './config';
import { checkLinkedin, checkX, lxSourceProblem, xLength, type LinkedinFields, type XFields } from './lxRules';
import type { Checked } from './postRules';
import type { PublishSource } from './sources';
import { X_LIMITS } from './xApi';

/**
 * LinkedIn and X in the post flow (posts.ts): the fields checked for one
 * target, the line the calendar shows, and the composer's starting words.
 */

type LxDoc = { linkedin: LinkedinFields } | { x: XFields };

export function buildLxFields(
  acc: Pick<ISocialAccount, 'platform' | 'organizations' | 'textLimit'>, t: { linkedin?: unknown; x?: unknown }, src: PublishSource, cfg: SocialConfig,
): Checked<LxDoc> {
  const platform = acc.platform === 'linkedin' ? 'linkedin' : 'x';
  const problem = lxSourceProblem(platform, src);
  if (problem) return { ok: false, errors: [problem] };
  if (platform === 'linkedin') {
    const c = checkLinkedin(t.linkedin, { orgPosting: cfg.linkedin.orgPosting, organizations: acc.organizations ?? [], fallbackTitle: src.name });
    return c.ok ? { ok: true, notes: c.notes, value: { linkedin: c.value } } : c;
  }
  const c = checkX(t.x, acc.textLimit ?? X_LIMITS.text);
  return c.ok ? { ok: true, notes: c.notes, value: { x: c.value } } : c;
}

export function lxPostTitle(p: Pick<ISocialPost, 'platform' | 'linkedin' | 'x' | 'source'>): string {
  const text = p.platform === 'linkedin' ? p.linkedin?.commentary : p.x?.text;
  return (text || p.source.name).slice(0, 120);
}

/** Cuts text to fit X's weighted limit on a word boundary. */
export function fitX(text: string, limit: number = X_LIMITS.text): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (xLength(clean) <= limit) return clean;
  const words = clean.split(' ');
  let out = '';
  for (const w of words) {
    const next = out ? `${out} ${w}` : w;
    if (xLength(`${next}...`) > limit) break;
    out = next;
  }
  return out ? `${out}...` : '';
}

/** The composer's starting words: the take's AI-written LinkedIn post, and for X a short line from the title or caption. */
export async function lxDraft(src: PublishSource): Promise<{ linkedin: { commentary: string }; x: { text: string } }> {
  const d = await MetadataDraft.findOne({ recordingId: src.recordingId }).select('platforms chosenTitle').lean<{ chosenTitle?: string; platforms?: { linkedin?: { post?: string }; tiktok?: { caption?: string } } }>();
  const linkedin = src.kind === 'clip' ? '' : d?.platforms?.linkedin?.post ?? '';
  const short = d?.platforms?.tiktok?.caption || (src.kind === 'clip' ? src.name : d?.chosenTitle || src.name);
  return { linkedin: { commentary: linkedin }, x: { text: fitX(short) } };
}
