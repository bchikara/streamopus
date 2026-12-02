/**
 * Marking AI-made videos as AI-made when they are published (EU AI Act
 * Art. 50(4) deep-fake disclosure; YouTube, TikTok, Meta and X policies).
 * Pure: no database, no network. Research and sources: docs/AI_AVATARS.md,
 * "Disclosure when publishing".
 *
 * Each publish adapter declares how its platform takes the label
 * (`PlatformAdapter.disclosure`):
 * - `field`: the API flag that sets the platform's own label (YouTube
 *   status.containsSyntheticMedia, TikTok post_info.is_aigc, Instagram
 *   is_ai_generated, a Facebook Reel's is_ai_generated, X made_with_ai).
 *   `onlyWhen` names the one choice the flag depends on (TikTok direct posts
 *   only; Facebook Reels only).
 * - `captionKey`: the text field that carries the line "Made with an AI
 *   avatar" when the flag does not apply (LinkedIn, a Facebook feed video).
 * - Neither (a TikTok inbox draft): Cue cannot label it; the person turns on
 *   TikTok's "AI-generated content" setting when finishing it in the app.
 *
 * The rule: an AI-made source (provenance.ts) always gets the label, locked
 * on; the client cannot turn it off. Any other source is unchanged, unless
 * the person turns the flag on themselves.
 */

export const AI_LINE = 'Made with an AI avatar';
export const AI_REASON = 'Made with an AI avatar, so it is labelled as AI-generated. This cannot be turned off.';
export const TIKTOK_INBOX_NOTE = 'TikTok drafts cannot be labelled from Cue: turn on "AI-generated content" in TikTok before you post it.';

export interface DisclosureSupport {
  /** The platform's API field for the AI label, as its docs name it; null when the platform has none. */
  field: string | null;
  /** The field applies only when this input key has this value (TikTok `mode: direct`, Facebook `format: reel`). */
  onlyWhen?: { key: string; value: string };
  /** The text field the AI line goes into when the field does not apply; null when Cue sends no text there. */
  captionKey: string | null;
  /** Where the platform documents it (or says there is nothing), for the check and the docs. */
  docs: string;
}

export type DisclosureHow = 'field' | 'caption' | 'in-app';

/** Stored on the post (SocialPost.aiDisclosure) and shown in the post list. */
export interface PostDisclosure { how: DisclosureHow; field?: string; required: boolean }

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function disclosureHow(s: DisclosureSupport, input: unknown): DisclosureHow {
  const x = rec(input);
  if (s.field && (!s.onlyWhen || x[s.onlyWhen.key] === s.onlyWhen.value)) return 'field';
  return s.captionKey ? 'caption' : 'in-app';
}

/**
 * True when the words already say the video is AI-made, in the person's own
 * phrasing ("AI-generated", "made with AI", "created by an AI avatar"), so the
 * line can be reworded but not removed.
 */
export function saysAiMade(text: string): boolean {
  return /\bAI[- ](generated|made|created|avatar)\b/i.test(text)
    || /\b(made|created|generated|produced) (with|by|using) (an? )?(AI|artificial intelligence)\b/i.test(text);
}

/** The text with the AI line at the end, unless it already says so. */
export function withAiLine(text: string): string {
  const t = text.trim();
  if (saysAiMade(t)) return t;
  return t ? `${t}\n\n${AI_LINE}` : AI_LINE;
}

export interface Disclosed { input: Record<string, unknown>; disclosure: PostDisclosure | null; notes: string[] }

/**
 * One target's fields with the rule applied, before its adapter checks them
 * (so a caption made too long by the line is refused like any other).
 * `aiMade`: the source is AI-made (required, locked on). Otherwise the
 * person may still ask for the label (`aiGenerated: true` on a field
 * platform); nothing else changes.
 */
export function applyDisclosure(s: DisclosureSupport, raw: unknown, aiMade: boolean): Disclosed {
  const input = { ...rec(raw) };
  const how = disclosureHow(s, input);
  const asked = input.aiGenerated === true;
  delete input.aiGenerated;
  if (!aiMade && !(asked && how === 'field')) return { input, disclosure: null, notes: [] };
  if (how === 'field') {
    input.aiGenerated = true;
    return { input, disclosure: { how, field: s.field ?? undefined, required: aiMade }, notes: [] };
  }
  if (how === 'caption' && s.captionKey) {
    input[s.captionKey] = withAiLine(typeof input[s.captionKey] === 'string' ? (input[s.captionKey] as string) : '');
    return { input, disclosure: { how, required: true }, notes: [] };
  }
  return { input, disclosure: { how: 'in-app', required: true }, notes: [TIKTOK_INBOX_NOTE] };
}

/** The label goes into the platform's fields after its adapter has checked them (checks keep only known fields). */
export function markBuilt(doc: Record<string, unknown>, platform: string, d: PostDisclosure | null): Record<string, unknown> {
  if (d?.how !== 'field') return doc;
  return { ...doc, [platform]: { ...rec(doc[platform]), aiGenerated: true } };
}

/** The post list's words for a post's label. */
export function disclosureLabel(d: PostDisclosure | undefined | null): string {
  if (!d) return '';
  if (d.how === 'field') return 'AI label on';
  if (d.how === 'caption') return 'AI line in caption';
  return 'Turn on AI label in app';
}
