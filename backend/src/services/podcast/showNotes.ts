/**
 * Show notes as podcast apps take them: plain text, or simple HTML from the
 * short list Apple and Spotify render (p, br, a, ul, ol, li, strong, b, em, i).
 * Everything else is dropped: other tags lose their markup but keep their text,
 * script and style lose their text too, every attribute but a link's http(s)
 * or mailto href is removed. Pure (checked by __checks__/podcast-feed.check.ts).
 */

const ALLOWED = new Set(['p', 'br', 'a', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i']);
const DROP_WITH_TEXT = /<(script|style|iframe|object|embed|template)\b[\s\S]*?<\/\1\s*>/gi;
const TAG = /<\/?([a-z][a-z0-9]*)\b([^<>]*)>/gi;
const HAS_TAG = /<\/?(p|br|a|ul|ol|li|strong|b|em|i)\b[^<>]*>/i;

/** & not starting a character reference, < and > as references: text that is safe inside HTML. */
function escapeText(s: string): string {
  return s.replace(/&(?!(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function hrefOf(attrs: string): string | null {
  const m = /\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs);
  const url = (m?.[2] ?? m?.[3] ?? m?.[4] ?? '').trim();
  return /^(https?:\/\/|mailto:)[^\s]+$/i.test(url) ? url : null;
}

function cleanTag(name: string, attrs: string, closing: boolean): string {
  const tag = name.toLowerCase();
  if (!ALLOWED.has(tag)) return '';
  if (tag === 'br') return '<br/>';
  if (closing) return `</${tag}>`;
  if (tag !== 'a') return `<${tag}>`;
  const href = hrefOf(attrs);
  return href ? `<a href="${escapeAttr(href)}">` : '<a>';
}

/** Simple HTML: allowed tags kept (without attributes but a link's address), text escaped. */
export function sanitizeNotesHtml(input: string): string {
  const src = input.replace(/<!--[\s\S]*?-->/g, '').replace(DROP_WITH_TEXT, '');
  let out = '';
  let last = 0;
  for (const m of src.matchAll(TAG)) {
    out += escapeText(src.slice(last, m.index));
    out += cleanTag(m[1], m[2] ?? '', m[0].startsWith('</'));
    last = (m.index ?? 0) + m[0].length;
  }
  return (out + escapeText(src.slice(last))).trim();
}

/** Plain text as HTML: a paragraph per blank-line-separated block, single line breaks kept. */
export function plainToHtml(text: string): string {
  return text.replace(/\r\n?/g, '\n').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean)
    .map((b) => `<p>${escapeText(b).replace(/\n/g, '<br/>')}</p>`).join('');
}

/** The notes for the feed's HTML fields: simple HTML when they hold tags, else the plain text as paragraphs. */
export function notesHtml(notes: string): string {
  return HAS_TAG.test(notes) ? sanitizeNotesHtml(notes) : plainToHtml(notes);
}

/** The notes with every tag removed and references decoded once, for fields that take plain text only. */
export function notesPlain(notes: string): string {
  const html = notesHtml(notes).replace(/<br\/>|<\/p>|<\/li>/g, '\n').replace(/<[^>]+>/g, '');
  return html.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim();
}
