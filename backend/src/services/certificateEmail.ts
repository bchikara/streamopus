import { esc } from './inviteEmail';
import { inkOn } from './webinarEmails';

/**
 * The email that carries an attendance certificate (PDF attached), in the
 * same light tape look as the other registrant emails, with the verification
 * address under the button. Pure: text and links in.
 */

export interface CertificateMailInput {
  host: string;
  title: string;
  name: string;
  code: string;
  verifyLink: string;
  unsubscribeLink: string;
  accent?: string;
}

export function certificateMail(o: CertificateMailInput): { subject: string; html: string; text: string } {
  const accent = o.accent && /^#[0-9a-f]{6}$/i.test(o.accent) ? o.accent : '#C7F000';
  const subject = `Your certificate: ${o.title}`;
  const lead = `Thanks for attending, ${o.name}.`;
  const body = `Your certificate of attendance for ${o.title} is attached as a PDF. Anyone can check it is genuine with the code ${o.code}.`;
  const html = `<!doctype html><html><body style="margin:0;background:#F6F7F8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#000">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border:2px solid #000;border-radius:20px;box-shadow:0 4px 0 0 #000">
<tr><td style="padding:28px 28px 0;font-size:14px;color:#4A4E55">${esc(o.host)}</td></tr>
<tr><td style="padding:6px 28px 0"><h1 style="margin:0;font-size:26px;line-height:1.2;font-weight:600">${esc(lead)}</h1>
<p style="margin:12px 0 0;font-size:16px">${esc(body)}</p></td></tr>
<tr><td style="padding:24px 28px 8px"><a href="${esc(o.verifyLink)}" style="display:inline-block;background:${accent};color:${inkOn(accent)};text-decoration:none;font-weight:700;font-size:16px;padding:14px 26px;border:2px solid #000;border-radius:999px;box-shadow:0 4px 0 0 #000">View your certificate</a></td></tr>
<tr><td style="padding:8px 28px 28px;font-size:13px;color:#4A4E55">Verification page: <a href="${esc(o.verifyLink)}" style="color:#000">${esc(o.verifyLink)}</a></td></tr>
</table>
<p style="font-size:12px;color:#6B6F76;margin:16px 0 0">Sent by Cue for ${esc(o.host)} because you registered. <a href="${esc(o.unsubscribeLink)}" style="color:#6B6F76">Stop these emails</a>.</p>
</td></tr></table></body></html>`;
  const text = `${lead}\n${body}\n\nView your certificate: ${o.verifyLink}\n\nSent by Cue for ${o.host} because you registered. Stop these emails: ${o.unsubscribeLink}`;
  return { subject, html, text };
}
