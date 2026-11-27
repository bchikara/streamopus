import { REPURPOSE_MAX_VERSIONS, type IRepurposeVersion, type RepurposeSource } from '../../models/RepurposeDraft';
import { sanitizeNotesHtml } from '../podcast/showNotes';

/**
 * Show notes Markdown as the simple HTML podcast apps render (p, br, a, ul,
 * li, strong, em: services/podcast/showNotes.ts), for an episode's
 * description; and the light version rule for drafts. Pure.
 */

export const EPISODE_NOTES_MAX = 20_000;

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Inline Markdown: [label](http...) links, **bold**, *em*; everything else escaped. */
function inline(text: string): string {
  return esc(text)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) => `<a href="${url.replace(/"/g, '&quot;')}">${label}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
}

function block(lines: string[]): string {
  if (lines.every((l) => /^\s*[-*]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*]\s+/, ''))}</li>`).join('')}</ul>`;
  const heading = /^#{1,6}\s+(.*)$/.exec(lines[0]);
  if (heading && lines.length === 1) return `<p><strong>${inline(heading[1])}</strong></p>`;
  return `<p>${lines.map(inline).join('<br/>')}</p>`;
}

/** Show notes for an episode. The top "# title" is dropped: the episode has its own title. */
export function markdownToNotesHtml(md: string): string {
  const blocks = md.replace(/\r\n?/g, '\n').split(/\n{2,}/).map((b) => b.split('\n').filter((l) => l.trim())).filter((b) => b.length);
  if (blocks[0]?.length === 1 && /^#\s+/.test(blocks[0][0])) blocks.shift();
  const html = sanitizeNotesHtml(blocks.map(block).join(''));
  if (html.length <= EPISODE_NOTES_MAX) return html;
  // Too long for the feed: cut at a block boundary.
  const cut = html.lastIndexOf('</p>', EPISODE_NOTES_MAX - 4);
  return cut > 0 ? html.slice(0, cut + 4) : html.slice(0, EPISODE_NOTES_MAX);
}

/** Owner saves within this long of the last kept version fold into it, so typing does not fill the history. */
export const VERSION_FOLD_MS = 10 * 60_000;

export interface VersionState { body: string; source: RepurposeSource; updatedAt: Date; versions: IRepurposeVersion[] }

/**
 * The history after the current text is replaced: the current text is kept
 * when it was written by Cue (AI or starter), or when the owner's last kept
 * version is older than VERSION_FOLD_MS. Newest first, capped.
 */
export function nextVersions(cur: VersionState, now: Date, force = false): IRepurposeVersion[] {
  if (!cur.body.trim()) return cur.versions;
  const last = cur.versions[0];
  const keep = force || cur.source !== 'owner' || !last || now.getTime() - last.savedAt.getTime() > VERSION_FOLD_MS;
  if (!keep) return cur.versions;
  return [{ body: cur.body, source: cur.source, savedAt: cur.updatedAt }, ...cur.versions].slice(0, REPURPOSE_MAX_VERSIONS);
}
