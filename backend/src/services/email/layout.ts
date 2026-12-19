/**
 * The one look every Cue email uses (docs/EMAILS.md): the light tape card
 * (white on #F6F7F8, 2px black outline, hard drop shadow), the Cue wordmark
 * drawn in text (no images, so nothing is fetched when the mail is opened and
 * no pixel can track anyone), lime only as the fill of the one main button
 * with black type on it, and a footer that says why the person got this and,
 * for optional mail, where to turn it off. Every string that goes into the
 * HTML is escaped here, so templates pass plain text and never build markup.
 * The plain-text part is made from the same spec, so the two never drift.
 */

export const LIME = '#C7F000';
const INK = '#000000';
const MUTED = '#4A4E55';
const FAINT = '#6B6F76';
const PANEL = '#F6F7F8';
const RED = '#FF3B1F';
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif";

export const esc = (v: string): string =>
  v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** Only web and mail links make it into an email; anything else (javascript:, data:) becomes "#". */
export function safeHref(v: string): string {
  return /^(https?:\/\/|mailto:)/i.test(v.trim()) ? v.trim() : '#';
}

/** Black or white text, whichever reads better on a fill (WCAG relative luminance). */
export function inkOn(hex: string): '#000000' | '#FFFFFF' {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  if (!m) return '#000000';
  const full = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  const lin = (i: number) => { const c = parseInt(full.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const l = 0.2126 * lin(0) + 0.7152 * lin(2) + 0.0722 * lin(4);
  return l > 0.179 ? '#000000' : '#FFFFFF';
}

/** A host's brand colour for the button, or lime when it is missing or not a plain #rrggbb. */
export const fillColour = (v?: string): string => (v && /^#[0-9a-f]{6}$/i.test(v) ? v : LIME);

export interface EmailButton { label: string; href: string; /** Host brand fill (webinar mail); lime when absent. */ fill?: string }

export interface EmailSpec {
  /** Hidden preview line shown by mail apps next to the subject. */
  preheader?: string;
  /** Small line above the heading ("Sam invited you to", the host's name). */
  eyebrow?: string;
  heading: string;
  /** Bold line under the heading (a date and time). */
  emphasis?: string;
  /** A time that no longer holds (cancelled booking), shown struck through. */
  struck?: string;
  paragraphs?: string[];
  /** A message a person wrote to the reader (a meeting follow-up), kept with its line breaks, not set off as a quote. */
  letter?: string;
  /** Words someone wrote (a note, a comment, a support message), kept with its line breaks. */
  quote?: string;
  /** Label/value rows (diagnostics in the support email). */
  facts?: Array<[string, string]>;
  bullets?: { title: string; items: string[] };
  button?: EmailButton;
  /** Shown before the button's address in the "or open this link" line. */
  linkNote?: string;
  /** Monospace block (a command for the team). */
  code?: string;
  /** Plain text links under the button, each a second action (billing: "Cancel the plan"). */
  links?: Array<{ label: string; href: string }>;
  footer: { why: string; manage?: { label: string; href: string } };
  /** White label (adv-white-label): the workspace's name drawn in place of the Cue wordmark. */
  brand?: string;
}

const p = (text: string, style = `margin:10px 0 0;font-size:15px;color:${MUTED}`) => `<p style="${style}">${esc(text)}</p>`;

function bodyHtml(s: EmailSpec): string {
  const parts: string[] = [];
  if (s.eyebrow) parts.push(p(s.eyebrow, `margin:0;font-size:14px;color:${MUTED}`));
  parts.push(`<h1 style="margin:6px 0 0;font-size:26px;line-height:1.25;font-weight:600;color:${INK}">${esc(s.heading)}</h1>`);
  if (s.emphasis) parts.push(`<p style="margin:10px 0 0;font-size:16px;color:${INK}"><b>${esc(s.emphasis)}</b></p>`);
  if (s.struck) parts.push(`<p style="margin:10px 0 0;font-size:16px;color:${MUTED};text-decoration:line-through">${esc(s.struck)}</p>`);
  for (const line of s.paragraphs ?? []) parts.push(p(line));
  if (s.letter) parts.push(`<p style="margin:16px 0 0;font-size:15px;line-height:1.55;color:${INK};white-space:pre-wrap">${esc(s.letter)}</p>`);
  if (s.quote) parts.push(`<p style="margin:16px 0 0;padding:12px 14px;background:${PANEL};border-left:4px solid ${INK};border-radius:8px;font-size:15px;color:${INK};white-space:pre-wrap">${esc(s.quote)}</p>`);
  if (s.facts?.length) {
    const rows = s.facts.map(([k, v]) => `<tr><td style="padding:3px 12px 3px 0;font-size:13px;color:${MUTED};vertical-align:top">${esc(k)}</td><td style="padding:3px 0;font-size:13px;color:${INK}">${esc(v)}</td></tr>`).join('');
    parts.push(`<table role="presentation" cellpadding="0" cellspacing="0" style="margin:16px 0 0">${rows}</table>`);
  }
  return parts.join('\n');
}

function buttonHtml(b: EmailButton, note?: string): string {
  const fill = fillColour(b.fill);
  const href = esc(safeHref(b.href));
  return `<tr><td style="padding:24px 28px 8px"><a href="${href}" style="display:inline-block;background:${fill};color:${inkOn(fill)};text-decoration:none;font-weight:700;font-size:16px;padding:14px 26px;border:2px solid ${INK};border-radius:999px;box-shadow:0 4px 0 0 ${INK}">${esc(b.label)}</a></td></tr>
<tr><td style="padding:8px 28px 0;font-size:13px;color:${MUTED}">${note ? `${esc(note)} ` : ''}Or open this link: <a href="${href}" style="color:${INK};word-break:break-all">${esc(b.href)}</a></td></tr>`;
}

function extrasHtml(s: EmailSpec): string {
  const out: string[] = [];
  if (s.bullets) {
    const items = s.bullets.items.map((i) => `<li>${esc(i)}</li>`).join('');
    out.push(`<tr><td style="padding:20px 28px 0"><p style="margin:0 0 6px;font-size:14px;font-weight:600;color:${INK}">${esc(s.bullets.title)}</p><ul style="margin:0;padding-left:18px;font-size:14px;color:${MUTED};line-height:1.6">${items}</ul></td></tr>`);
  }
  if (s.links?.length) {
    const items = s.links.map((l) => `<a href="${esc(safeHref(l.href))}" style="color:${INK};font-weight:600">${esc(l.label)}</a>`).join(' &nbsp;&middot;&nbsp; ');
    out.push(`<tr><td style="padding:16px 28px 0;font-size:14px">${items}</td></tr>`);
  }
  if (s.code) out.push(`<tr><td style="padding:16px 28px 0"><pre style="margin:0;padding:12px;background:${PANEL};border-radius:8px;font-size:12px;white-space:pre-wrap;word-break:break-all">${esc(s.code)}</pre></td></tr>`);
  return out.join('\n');
}

function footerHtml(f: EmailSpec['footer']): string {
  const manage = f.manage ? ` <a href="${esc(safeHref(f.manage.href))}" style="color:${FAINT}">${esc(f.manage.label)}</a>.` : '';
  return `<p style="max-width:560px;font-size:12px;line-height:1.5;color:${FAINT};margin:16px 0 0">${esc(f.why)}${manage}</p>`;
}

/** Cue's wordmark (red dot + "Cue"), or a white-labelled workspace's name in plain type. */
function wordmark(brand?: string): string {
  const mark = brand ? '' : `<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${RED};margin-right:6px"></span>`;
  return `<tr><td style="padding:28px 28px 8px">${mark}<b style="font-size:20px;color:${INK}">${esc(brand || 'Cue')}</b></td></tr>`;
}

export function renderHtml(s: EmailSpec): string {
  const preheader = s.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(s.preheader)}</div>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(s.heading)}</title></head>
<body style="margin:0;background:${PANEL};font-family:${FONT};color:${INK}">${preheader}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border:2px solid ${INK};border-radius:20px;box-shadow:0 4px 0 0 ${INK}">
${wordmark(s.brand)}
<tr><td style="padding:8px 28px ${s.button || s.bullets || s.code ? '0' : '28px'}">${bodyHtml(s)}</td></tr>
${s.button ? buttonHtml(s.button, s.linkNote) : ''}
${extrasHtml(s)}
${s.button || s.bullets || s.code || s.links?.length ? '<tr><td style="padding:0 0 28px"></td></tr>' : ''}
</table>
${footerHtml(s.footer)}
</td></tr></table></body></html>`;
}

export function renderText(s: EmailSpec): string {
  const lines: string[] = [];
  if (s.eyebrow) lines.push(s.eyebrow);
  lines.push(s.heading);
  if (s.emphasis) lines.push(s.emphasis);
  if (s.struck) lines.push(`Was: ${s.struck}`);
  for (const para of s.paragraphs ?? []) lines.push('', para);
  if (s.letter) lines.push('', s.letter);
  if (s.quote) lines.push('', ...s.quote.split('\n').map((l) => `> ${l}`));
  if (s.facts?.length) lines.push('', ...s.facts.map(([k, v]) => `${k}: ${v}`));
  if (s.button) lines.push('', `${s.button.label}: ${safeHref(s.button.href)}`, ...(s.linkNote ? [s.linkNote] : []));
  if (s.bullets) lines.push('', `${s.bullets.title}:`, ...s.bullets.items.map((i) => `- ${i}`));
  if (s.code) lines.push('', s.code);
  for (const l of s.links ?? []) lines.push('', `${l.label}: ${safeHref(l.href)}`);
  lines.push('', '--', s.footer.why);
  if (s.footer.manage) lines.push(`${s.footer.manage.label}: ${safeHref(s.footer.manage.href)}`);
  return lines.join('\n');
}

/**
 * Subject lines: plain text, no emoji or pictographs, no control characters,
 * one line, at most 150 characters. Sentence case is the templates' job (the
 * check in services/email/__checks__ holds them to it); a show's own title
 * is kept as the host wrote it.
 */
export function cleanSubject(v: string): string {
  const plain = v
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > 150 ? `${plain.slice(0, 147)}...` : plain;
}

export interface RenderedEmail { subject: string; html: string; text: string }

export function renderEmail(subject: string, spec: EmailSpec): RenderedEmail {
  return { subject: cleanSubject(subject), html: renderHtml(spec), text: renderText(spec) };
}
