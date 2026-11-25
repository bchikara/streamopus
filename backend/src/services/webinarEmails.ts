import { esc } from './inviteEmail';

/**
 * The emails a registrant receives, in the light tape look with the host's
 * brand accent on the one button: confirmation (with the personal watch link
 * and a calendar file), reminders, "We're live", and "Replay is ready". Each
 * carries an unsubscribe link (that registrant only). Pure: links and text in.
 */

export type WebinarMailKind = 'confirm' | 'reminder' | 'live' | 'replay';

export interface WebinarMailInput {
  kind: WebinarMailKind;
  host: string;
  title: string;
  name: string;
  when: string;
  watchLink: string;
  unsubscribeLink: string;
  accent?: string;
  /** For reminders: "tomorrow", "in one hour". */
  lead?: string;
  /** For the replay: when access ends, as text. */
  expires?: string;
}

/** Black or white text, whichever reads better on the accent (WCAG relative luminance). */
export function inkOn(hex: string): '#000000' | '#FFFFFF' {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  if (!m) return '#000000';
  const full = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  const lin = (i: number) => { const c = parseInt(full.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const l = 0.2126 * lin(0) + 0.7152 * lin(2) + 0.0722 * lin(4);
  return l > 0.179 ? '#000000' : '#FFFFFF';
}

const safeAccent = (v?: string) => (v && /^#[0-9a-f]{6}$/i.test(v) ? v : '#C7F000');

function copy(o: WebinarMailInput): { subject: string; lead: string; button: string; body: string } {
  switch (o.kind) {
    case 'confirm': return { subject: `You're registered: ${o.title}`, lead: `You're registered, ${o.name}.`, button: 'Your watch page', body: `${o.when}. Use the button below to watch; it is your own link, so keep it to yourself.` };
    case 'reminder': return { subject: `${o.lead ? o.lead[0].toUpperCase() + o.lead.slice(1) : 'Soon'}: ${o.title}`, lead: `${o.title} starts ${o.lead ?? 'soon'}.`, button: 'Your watch page', body: `${o.when}.` };
    case 'live': return { subject: `We're live: ${o.title}`, lead: `${o.title} is live now.`, button: 'Watch now', body: 'Join from your browser, no download needed.' };
    case 'replay': return { subject: `Replay is ready: ${o.title}`, lead: `The replay of ${o.title} is ready.`, button: 'Watch the replay', body: o.expires ? `You can watch it until ${o.expires}.` : 'Watch it whenever suits you.' };
  }
}

export function webinarMail(o: WebinarMailInput): { subject: string; html: string; text: string } {
  const c = copy(o);
  const accent = safeAccent(o.accent);
  const html = `<!doctype html><html><body style="margin:0;background:#F6F7F8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#000">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border:2px solid #000;border-radius:20px;box-shadow:0 4px 0 0 #000">
<tr><td style="padding:28px 28px 0;font-size:14px;color:#4A4E55">${esc(o.host)}</td></tr>
<tr><td style="padding:6px 28px 0"><h1 style="margin:0;font-size:26px;line-height:1.2;font-weight:600">${esc(c.lead)}</h1>
<p style="margin:12px 0 0;font-size:16px">${esc(c.body)}</p></td></tr>
<tr><td style="padding:24px 28px 8px"><a href="${esc(o.watchLink)}" style="display:inline-block;background:${accent};color:${inkOn(accent)};text-decoration:none;font-weight:700;font-size:16px;padding:14px 26px;border:2px solid #000;border-radius:999px;box-shadow:0 4px 0 0 #000">${esc(c.button)}</a></td></tr>
<tr><td style="padding:8px 28px 28px;font-size:13px;color:#4A4E55">Or open: <a href="${esc(o.watchLink)}" style="color:#000">${esc(o.watchLink)}</a></td></tr>
</table>
<p style="font-size:12px;color:#6B6F76;margin:16px 0 0">Sent by Cue for ${esc(o.host)} because you registered. <a href="${esc(o.unsubscribeLink)}" style="color:#6B6F76">Stop these emails</a>.</p>
</td></tr></table></body></html>`;
  const text = `${c.lead}\n${c.body}\n\n${c.button}: ${o.watchLink}\n\nSent by Cue for ${o.host} because you registered. Stop these emails: ${o.unsubscribeLink}`;
  return { subject: c.subject, html, text };
}
