import { ALL_EMAIL_KINDS, EMAIL_KINDS, type EmailGroup } from './catalog';
import { mailHeaders } from './headers';
import { esc } from './layout';
import { sampleEmail } from './samples';

/**
 * The small HTML pages the API serves for email: the one-click unsubscribe
 * confirm and done pages (a link scanner's GET must never unsubscribe, so
 * the GET only shows a button that POSTs), and the dev-only preview index.
 * Same light tape look as the emails. Inline styles only; served with
 * PAGE_CSP, which allows nothing else (no scripts, no images, no frames).
 */

export const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title></head>
<body style="margin:0;background:#F6F7F8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#000;padding:32px 16px">
<main style="max-width:640px;margin:0 auto;background:#fff;border:2px solid #000;border-radius:20px;box-shadow:0 4px 0 0 #000;padding:28px">
<p style="margin:0 0 12px"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:#FF3B1F;margin-right:6px"></span><b style="font-size:20px">Cue</b></p>
${body}
</main></body></html>`;
}

const BUTTON = 'display:inline-block;background:#C7F000;color:#000;font:700 16px inherit;padding:14px 26px;border:2px solid #000;border-radius:999px;box-shadow:0 4px 0 0 #000;cursor:pointer';

export function unsubscribeConfirmPage(question: string): string {
  return page('Unsubscribe', `<h1 style="margin:0;font-size:26px;font-weight:600">${esc(question)}</h1>
<form method="post" style="margin:24px 0 0"><button type="submit" style="${BUTTON}">Yes, stop these emails</button></form>`);
}

export function unsubscribeResultPage(message: string, ok: boolean): string {
  return page(ok ? 'Unsubscribed' : 'Link not valid', `<h1 style="margin:0;font-size:26px;font-weight:600">${ok ? 'Done' : 'This link does not work'}</h1>
<p style="margin:12px 0 0;font-size:16px;color:#4A4E55">${esc(message)}</p>`);
}

const GROUP_LABEL: Record<EmailGroup, string> = {
  account: 'Account', sessions: 'Sessions and invites', team: 'Team', notifications: 'Notifications', webinar: 'Webinars', support: 'Support', meetings: 'Meetings', lifecycle: 'Lifecycle (tips, digest, usage)', members: "Creators' members",
};

function row(kind: (typeof ALL_EMAIL_KINDS)[number]): string {
  const info = EMAIL_KINDS[kind];
  const m = sampleEmail(kind);
  const { headers } = mailHeaders({ kind, messageIdDomain: 'cue.example', unsubscribeUrl: 'https://api.cue.example/api/email/unsubscribe/sample', now: 0, random: 'preview' });
  const heads = Object.entries(headers).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join('<br>');
  return `<li style="margin:0 0 16px;padding:0 0 16px;border-bottom:1px solid #E3E5E8">
<b>${esc(info.label)}</b> <span style="font-size:12px;color:#4A4E55">${esc(kind)} · ${info.required ? 'required' : `optional (${info.unsubscribe})`}${info.replyTo ? ` · Reply-To ${info.replyTo}` : ''}</span><br>
<span style="font-size:14px">Subject: ${esc(m.subject)}</span><br>
<a href="emails/${esc(kind)}" style="color:#000">HTML</a> · <a href="emails/${esc(kind)}?format=text" style="color:#000">Plain text</a>
<div style="margin:6px 0 0;font:12px ui-monospace,Menlo,monospace;color:#4A4E55">${heads}</div></li>`;
}

export function previewIndexPage(): string {
  const groups = [...new Set(ALL_EMAIL_KINDS.map((k) => EMAIL_KINDS[k].group))];
  const sections = groups.map((g) => `<h2 style="margin:28px 0 12px;font-size:18px">${esc(GROUP_LABEL[g])}</h2>
<ul style="list-style:none;margin:0;padding:0">${ALL_EMAIL_KINDS.filter((k) => EMAIL_KINDS[k].group === g).map(row).join('')}</ul>`).join('');
  return page('Cue emails', `<h1 style="margin:0;font-size:26px;font-weight:600">Every Cue email (${ALL_EMAIL_KINDS.length})</h1>
<p style="margin:8px 0 0;font-size:14px;color:#4A4E55">Sample data, development only. The list lives in services/email/catalog.ts and docs/EMAILS.md.</p>${sections}`);
}
