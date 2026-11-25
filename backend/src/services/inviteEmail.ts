/**
 * The invite a guest or producer receives (Riverside's studio invite: who
 * invited you, when, your role, one join button, what to have ready, and a
 * calendar event). Every value from people is escaped; the link is built by
 * the server from the session, never taken from the request.
 */

export type InviteRole = 'guest' | 'producer';

const ROLE_LINE: Record<InviteRole, string> = {
  guest: 'You are a guest: you will be on camera and recorded.',
  producer: 'You are a producer: you help run the show behind the scenes and are not recorded.',
};

export const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** Offset of `tz` from UTC at `utcMs`, in ms. */
function offsetAt(utcMs: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs));
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour') % 24, n('minute'), n('second')) - utcMs;
}

/** Start and end of a booking as real instants, from its day, wall-clock times and time zone. */
export function bookingSlot(date: Date | string, start: string, end: string, tz: string): { start: number; end: number } | null {
  const ymd = (date instanceof Date ? date.toISOString() : String(date)).slice(0, 10);
  const at = (hm: string) => {
    const [y, mo, d] = ymd.split('-').map(Number);
    const [h, mi] = (/^\d{1,2}:\d{2}$/.test(hm) ? hm : '00:00').split(':').map(Number);
    const wall = Date.UTC(y, mo - 1, d, h, mi);
    try { const first = wall - offsetAt(wall, tz); return wall - offsetAt(first, tz); } catch { return wall; }
  };
  const s = at(start); let e = at(end || start);
  if (Number.isNaN(s)) return null;
  if (!(e > s)) e += 86400000;
  return { start: s, end: e };
}

export function inviteEmail(o: { host: string; title: string; role: InviteRole; link: string; when?: string; note?: string }) {
  const subject = `${o.host} invited you to ${o.title}`;
  const html = `<!doctype html><html><body style="margin:0;background:#F6F7F8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#000">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border:2px solid #000;border-radius:20px;box-shadow:0 4px 0 0 #000">
<tr><td style="padding:28px 28px 8px"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:#FF3B1F;margin-right:6px"></span><b style="font-size:20px">Cue</b></td></tr>
<tr><td style="padding:8px 28px 0">
<p style="margin:0;font-size:14px;color:#4A4E55">${esc(o.host)} invited you to</p>
<h1 style="margin:6px 0 0;font-size:28px;line-height:1.2;font-weight:600">${esc(o.title)}</h1>
${o.when ? `<p style="margin:10px 0 0;font-size:16px"><b>${esc(o.when)}</b></p>` : ''}
<p style="margin:10px 0 0;font-size:15px;color:#4A4E55">${ROLE_LINE[o.role]}</p>
${o.note ? `<p style="margin:16px 0 0;padding:12px 14px;background:#F6F7F8;border-radius:12px;font-size:15px">${esc(o.note)}</p>` : ''}
</td></tr>
<tr><td style="padding:24px 28px 8px"><a href="${esc(o.link)}" style="display:inline-block;background:#C7F000;color:#000;text-decoration:none;font-weight:700;font-size:16px;padding:14px 26px;border:2px solid #000;border-radius:999px;box-shadow:0 4px 0 0 #000">Join from your browser</a></td></tr>
<tr><td style="padding:8px 28px 0;font-size:13px;color:#4A4E55">No download, no account. Or open this link: <a href="${esc(o.link)}" style="color:#000">${esc(o.link)}</a></td></tr>
<tr><td style="padding:20px 28px 28px"><p style="margin:0 0 6px;font-size:14px;font-weight:600">Before you join</p>
<ul style="margin:0;padding-left:18px;font-size:14px;color:#4A4E55;line-height:1.6"><li>Wear headphones so nobody hears an echo.</li><li>Use Chrome, Edge or Safari on a laptop if you can.</li><li>Find a quiet room; you check your camera and mic on the way in.</li></ul></td></tr>
</table>
<p style="font-size:12px;color:#6B6F76;margin:16px 0 0">Sent by Cue for ${esc(o.host)}. If you weren't expecting this, you can ignore it.</p>
</td></tr></table></body></html>`;
  const text = `${o.host} invited you to ${o.title}${o.when ? `\n${o.when}` : ''}\n${ROLE_LINE[o.role]}${o.note ? `\n\n${o.note}` : ''}\n\nJoin from your browser: ${o.link}\n\nBefore you join: wear headphones, use Chrome, Edge or Safari, find a quiet room.`;
  return { subject, html, text };
}

/** The note sent when a booking is cancelled or a person is taken off it; the attached CANCEL removes it from their calendar. */
export function cancelEmail(o: { host: string; title: string; when?: string; removed: boolean }) {
  const subject = `Cancelled: ${o.title}`;
  const after = o.removed ? 'You do not need to join. If it was in your calendar, it is taken out.' : 'The join link no longer works. If it was in your calendar, it is taken out.';
  const line = o.removed ? `${o.host} took you off the invite list for this session.` : `${o.host} cancelled this session.`;
  const html = `<!doctype html><html><body style="margin:0;background:#F6F7F8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#000">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border:2px solid #000;border-radius:20px;box-shadow:0 4px 0 0 #000">
<tr><td style="padding:28px 28px 8px"><b style="font-size:20px">Cue</b></td></tr>
<tr><td style="padding:8px 28px 28px">
<h1 style="margin:0;font-size:26px;line-height:1.2;font-weight:600">${esc(o.title)}</h1>
${o.when ? `<p style="margin:10px 0 0;font-size:16px;text-decoration:line-through;color:#4A4E55">${esc(o.when)}</p>` : ''}
<p style="margin:12px 0 0;font-size:15px">${esc(line)} ${after}</p>
</td></tr></table>
<p style="font-size:12px;color:#6B6F76;margin:16px 0 0">Sent by Cue for ${esc(o.host)}.</p>
</td></tr></table></body></html>`;
  const text = `${line}\n${o.title}${o.when ? `\nWas: ${o.when}` : ''}\n\n${after}`;
  return { subject, html, text };
}
