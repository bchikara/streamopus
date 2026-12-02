import type { DisclosureInfo, Post } from './socialApi';

/**
 * The AI label in the composer and the post list, the same rule as the
 * server (backend services/social/aiDisclosure.ts), which applies it again
 * whatever is sent:
 * - a video made with an AI avatar is always labelled: the platform's own
 *   field, locked on; or, where the platform has none, the line "Made with an
 *   AI avatar" at the end of the words (it can be reworded, not removed);
 * - a TikTok draft cannot be labelled from Cue: the creator turns the label
 *   on in TikTok;
 * - any other video is unchanged; the person may turn the field on.
 */

export const AI_LINE = 'Made with an AI avatar';

export type AiHow = 'field' | 'caption' | 'in-app' | 'none';

export function aiHow(d: DisclosureInfo | undefined, fields: Record<string, unknown> | undefined): AiHow {
  if (!d) return 'none';
  const x = fields ?? {};
  if (d.field && (!d.onlyWhen || x[d.onlyWhen.key] === d.onlyWhen.value)) return 'field';
  return d.captionKey ? 'caption' : 'in-app';
}

/** The words already say the video is AI-made (the person's own phrasing counts). */
export function saysAiMade(text: string): boolean {
  return /\bAI[- ](generated|made|created|avatar)\b/i.test(text)
    || /\b(made|created|generated|produced) (with|by|using) (an? )?(AI|artificial intelligence)\b/i.test(text);
}

export function withAiLine(text: string): string {
  const t = text.trim();
  if (saysAiMade(t)) return t;
  return t ? `${t}\n\n${AI_LINE}` : AI_LINE;
}

export interface AiRow { kind: 'switch' | 'line' | 'app' | 'hidden'; on: boolean; locked: boolean; text: string }

/** What one platform's section shows about the label. */
export function aiRow(how: AiHow, aiMade: boolean, asked: boolean, platform: string): AiRow {
  if (how === 'field') {
    if (aiMade) return { kind: 'switch', on: true, locked: true, text: `Made with an AI avatar, so ${platform} shows it as AI-generated. This stays on.` };
    return { kind: 'switch', on: asked, locked: false, text: `Turn on if the video shows realistic people or events made or changed with AI. ${platform} shows a label.` };
  }
  if (!aiMade) return { kind: 'hidden', on: false, locked: false, text: '' };
  if (how === 'caption') return { kind: 'line', on: true, locked: true, text: `${platform} has no AI label Cue can set, so the words end with "${AI_LINE}". You can reword it but not remove it.` };
  if (how === 'in-app') return { kind: 'app', on: false, locked: true, text: 'TikTok drafts cannot be labelled from Cue. Turn on "AI-generated content" in TikTok before you post it.' };
  return { kind: 'hidden', on: false, locked: false, text: '' };
}

/** The post list's chip, or null for a post with no label. */
export function aiChip(post: Pick<Post, 'aiDisclosure'>): { label: string; title: string } | null {
  const d = post.aiDisclosure;
  if (!d) return null;
  if (d.how === 'field') return { label: 'AI label', title: `Labelled AI-generated on the platform${d.field ? ` (${d.field})` : ''}.` };
  if (d.how === 'caption') return { label: 'AI label in words', title: `The words say "${AI_LINE}": this platform has no AI label Cue can set.` };
  return { label: 'Label in TikTok', title: 'Turn on "AI-generated content" in TikTok before you post the draft.' };
}
