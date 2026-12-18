import { api } from '@/lib/api';
import type { ComposeSource, FacebookInput, InstagramInput, LinkedinInput, TiktokInput, XInput, YoutubeInput } from '@/lib/social/socialApi';

/**
 * Post copy checks and "Fix it" (backend utils/seoRules.ts, services/seo/,
 * REST /api/seo). The composer holds each platform's fields in its own shape;
 * `copyOf` reads the words to check from them and `applyFix` writes a fix
 * back into the same shape, touching only title, text, tags and chapters.
 */

export type SeoPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'linkedin' | 'x';
export interface SeoCheck { id: string; ok: boolean; label: string; tip?: string; fixable: boolean }
export interface SeoReport { platform: SeoPlatform; keyword: string; passed: number; total: number; checks: SeoCheck[] }
export interface SeoCopy {
  platform: SeoPlatform; title: string; description: string; tags: string[]; keyword: string;
  hasChapters: boolean | null; chaptersOn: boolean; captions: boolean | null; noTitle?: boolean;
}
export interface SeoFields { title: string; description: string; tags: string[]; chaptersOn: boolean }
export interface SeoFix { fields: SeoFields; by: 'ai' | 'rules'; report: SeoReport; note?: string; ai: boolean }

export type PlatformInput = YoutubeInput | TiktokInput | InstagramInput | FacebookInput | LinkedinInput | XInput;

type Reply<T> = { success?: boolean; message?: string; code?: string; status?: number } & Partial<T>;
export type Result<T> = { ok: true; value: T } | { ok: false; message: string };

const fail = (r: Reply<unknown>, fallback: string): { ok: false; message: string } => ({ ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback });

export async function scoreCopy(copy: SeoCopy): Promise<Result<SeoReport>> {
  const r = (await api.post('/api/seo/score', copy)) as Reply<{ report: SeoReport }>;
  return r.success && r.report ? { ok: true, value: r.report } : fail(r, 'Could not check the words.');
}

/** `source`: the post's clip or export, so the server can read its transcript for the keyword and true detail. */
export async function fixCopy(copy: SeoCopy, source?: Pick<ComposeSource, 'kind' | 'id'>): Promise<Result<SeoFix>> {
  const r = (await api.post('/api/seo/fix', source ? { ...copy, source: { kind: source.kind, id: source.id } } : copy)) as Reply<SeoFix>;
  return r.success && r.fields && r.report && r.by ? { ok: true, value: { fields: r.fields, by: r.by, report: r.report, note: r.note, ai: Boolean(r.ai) } } : fail(r, 'Could not fix the words.');
}

/** The words to check for one platform's fields. */
export function copyOf(platform: SeoPlatform, input: PlatformInput, source: ComposeSource, keyword: string): SeoCopy {
  const base = { platform, keyword, tags: [] as string[], title: '', hasChapters: null, chaptersOn: false, captions: null };
  switch (platform) {
    case 'youtube': {
      const y = input as YoutubeInput;
      const choices = source.captionChoices ?? [];
      return { ...base, title: y.title, description: y.description, tags: y.tags, hasChapters: source.chapters >= 3, chaptersOn: y.chapters, captions: choices.length ? (y.captions ?? []).length > 0 : null };
    }
    case 'facebook': {
      const f = input as FacebookInput;
      return { ...base, title: f.title, description: f.description, noTitle: f.format === 'reel' };
    }
    case 'linkedin': return { ...base, description: (input as LinkedinInput).commentary };
    case 'x': return { ...base, description: (input as XInput).text };
    default: return { ...base, description: (input as TiktokInput | InstagramInput).caption };
  }
}

/** The platform's fields with a fix written in. */
export function applyFix<T extends PlatformInput>(platform: SeoPlatform, input: T, f: SeoFields): T {
  switch (platform) {
    case 'youtube': return { ...input, title: f.title.slice(0, 100), description: f.description, tags: f.tags, chapters: f.chaptersOn };
    case 'facebook': return (input as FacebookInput).format === 'reel' ? { ...input, description: f.description } : { ...input, title: f.title, description: f.description };
    case 'linkedin': return { ...input, commentary: f.description };
    case 'x': return { ...input, text: f.description };
    default: return { ...input, caption: f.description };
  }
}

export const isSeoPlatform = (p: string): p is SeoPlatform => ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x'].includes(p);
