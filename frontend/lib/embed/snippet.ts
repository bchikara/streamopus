/**
 * The embed's iframe code (mirrors backend utils/embedRules.ts embedSnippet,
 * checked by lib/embed/__checks__/snippet.check.mjs): the player address with
 * the chosen options, a title for screen readers, autoplay/fullscreen allowed.
 * No imports: the check loads it directly.
 */

export interface SnippetOptions { autoplay: boolean; chat: boolean; start: number }

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function embedSnippet(o: { url: string; title: string; options: SnippetOptions }): string {
  const q = new URLSearchParams();
  if (o.options.autoplay) q.set('autoplay', '1');
  if (!o.options.chat) q.set('chat', '0');
  if (o.options.start > 0) q.set('t', String(Math.floor(o.options.start)));
  const qs = q.toString();
  const src = `${o.url}${qs ? `?${qs}` : ''}`;
  const width = o.options.chat ? 960 : 640;
  return `<iframe src="${esc(src)}" title="${esc(o.title.slice(0, 120))}" width="${width}" height="360" style="border:0;max-width:100%" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>`;
}
