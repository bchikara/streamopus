/**
 * Keeps a script's structure and drops its looks. Text pasted from a web page,
 * Docs or Word carries colours, backgrounds and fonts (a script pasted from a
 * dark page turned the teleprompter black on black); like Docs' and Notion's
 * paste without formatting, only paragraphs, headings, lists, bold, italic and
 * underline survive, with no attributes at all.
 */

const KEEP = new Set(['P', 'DIV', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3']);
const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'TEMPLATE', 'META', 'LINK', 'HEAD', 'TITLE', 'NOSCRIPT', 'SVG', 'IMG', 'VIDEO', 'AUDIO']);

function clean(node: Node, doc: Document): Node[] {
  if (node.nodeType === Node.TEXT_NODE) return [doc.createTextNode(node.textContent ?? '')];
  if (node.nodeType !== Node.ELEMENT_NODE) return [];
  const el = node as Element;
  if (DROP.has(el.tagName)) return [];
  const kids = Array.from(el.childNodes).flatMap((c) => clean(c, doc));
  if (!KEEP.has(el.tagName)) return kids;
  const out = doc.createElement(el.tagName.toLowerCase());
  kids.forEach((k) => out.appendChild(k));
  return [out];
}

export function cleanRich(html: string): string {
  if (typeof DOMParser === 'undefined' || !html) return html;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const wrap = doc.createElement('div');
  Array.from(doc.body.childNodes).flatMap((n) => clean(n, doc)).forEach((n) => wrap.appendChild(n));
  return wrap.innerHTML;
}

/** Plain text as paragraphs (each line its own), for pastes that carry no HTML. */
export function textToHtml(text: string): string {
  const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
  return text.split(/\r?\n/).map((l) => (l.trim() ? `<p>${esc(l)}</p>` : '<p><br></p>')).join('');
}
