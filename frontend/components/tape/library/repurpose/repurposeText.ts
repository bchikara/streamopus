/**
 * Pure helpers for the written drafts of a take (show notes, blog post,
 * newsletter, X thread, LinkedIn post): labels, file names, Markdown to plain
 * text for the .txt download, and the X thread split into posts with their
 * lengths. Mirrors the backend's separators (services/repurpose/starter.ts).
 * Checked by __checks__/repurpose-text.check.mjs.
 */

export type RepurposeKind = 'show-notes' | 'blog' | 'newsletter' | 'x-thread' | 'linkedin';
export type RepurposeSource = 'ai' | 'starter' | 'owner';

export const KINDS: ReadonlyArray<{ id: RepurposeKind; label: string; what: string }> = [
  { id: 'show-notes', label: 'Show notes', what: 'a summary, chapters with timestamps and the links mentioned' },
  { id: 'blog', label: 'Blog post', what: 'a blog post with a section per topic' },
  { id: 'newsletter', label: 'Newsletter', what: 'an email to your subscribers with a subject line' },
  { id: 'x-thread', label: 'X thread', what: 'a numbered thread of short posts' },
  { id: 'linkedin', label: 'LinkedIn', what: 'a LinkedIn post in your voice' },
];

export const X_POST_LIMIT = 280;
export const LINKEDIN_LIMIT = 3000;
export const THREAD_SEPARATOR = '\n\n---\n\n';

export const kindLabel = (k: RepurposeKind): string => KINDS.find((x) => x.id === k)?.label ?? k;

/** "Weekly shipping - Show notes.md" with characters file systems refuse removed. */
export function draftFileName(takeName: string, kind: RepurposeKind, ext: 'md' | 'txt'): string {
  const base = takeName.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Recording';
  return `${base} - ${kindLabel(kind)}.${ext}`;
}

/** Markdown as plain text: headings without #, links as "label (url)", no bold/italic markers. */
export function markdownToPlain(md: string): string {
  return md.replace(/\r\n?/g, '\n').split('\n').map((line) => line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^---$/, '')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) => (url.replace(/^https?:\/\//, '') === label ? url : `${label} (${url})`))
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, '$1$2'))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** The X thread's posts with their lengths (empty posts dropped). */
export function threadPosts(body: string): Array<{ text: string; length: number; over: boolean }> {
  return body.replace(/\r\n?/g, '\n').split(/\n\s*---\s*\n/).map((p) => p.trim()).filter(Boolean)
    .map((text) => ({ text, length: [...text].length, over: [...text].length > X_POST_LIMIT }));
}

/** Short line under the editor: who wrote the current text. */
export function sourceLine(source: RepurposeSource, edited: boolean): string {
  if (source === 'ai') return edited ? 'Written by AI, then edited by you.' : 'Written by AI from the transcript. Read it before you post.';
  if (source === 'starter') return 'A starter built from the transcript and chapters, without AI. Finish it before you post.';
  return 'Your version.';
}

/** "Today 14:05" style label for a version. */
export function versionLabel(iso: string, source: RepurposeSource, now = new Date()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const day = d.toDateString() === now.toDateString() ? 'Today' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const who = source === 'ai' ? 'AI' : source === 'starter' ? 'Starter' : 'You';
  return `${day} ${time} · ${who}`;
}
