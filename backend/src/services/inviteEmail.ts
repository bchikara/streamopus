import { esc, renderEmail, type RenderedEmail } from './email/layout';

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

export { esc };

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

export type InviteVariant = 'invite' | 'update' | 'reminder-day' | 'reminder-hour';

const SUBJECT_PREFIX: Record<InviteVariant, string> = { invite: '', update: 'New time: ', 'reminder-day': 'Tomorrow: ', 'reminder-hour': 'In an hour: ' };

export interface InviteMailInput {
  host: string; title: string; role: InviteRole; link: string; when?: string; note?: string;
  variant?: InviteVariant;
  /** Reminders only: the page that stops reminders for this booking. */
  stopRemindersLink?: string;
}

export function inviteEmail(o: InviteMailInput): RenderedEmail {
  const variant = o.variant ?? 'invite';
  const reminder = variant === 'reminder-day' || variant === 'reminder-hour';
  const lead = variant === 'update' ? `${o.host} moved` : reminder ? `Coming up with ${o.host}` : `${o.host} invited you to`;
  return renderEmail(`${SUBJECT_PREFIX[variant]}${o.host} invited you to ${o.title}`, {
    preheader: o.when ? `${o.when}. Join from your browser.` : 'Join from your browser, no download.',
    eyebrow: lead,
    heading: o.title,
    emphasis: o.when,
    paragraphs: [ROLE_LINE[o.role]],
    quote: o.note,
    button: { label: 'Join from your browser', href: o.link },
    linkNote: 'No download, no account.',
    bullets: { title: 'Before you join', items: ['Wear headphones so nobody hears an echo.', 'Use Chrome, Edge or Safari on a laptop if you can.', 'Find a quiet room; you check your camera and mic on the way in.'] },
    footer: reminder && o.stopRemindersLink
      ? { why: `Sent by Cue for ${o.host} because they invited this address to a session.`, manage: { label: 'Stop reminders for this session', href: o.stopRemindersLink } }
      : { why: `Sent by Cue for ${o.host} because they invited this address. If you were not expecting it, you can ignore it.` },
  });
}

/** The note sent when a booking is cancelled or a person is taken off it; the attached CANCEL removes it from their calendar. */
export function cancelEmail(o: { host: string; title: string; when?: string; removed: boolean }): RenderedEmail {
  const after = o.removed ? 'You do not need to join. If it was in your calendar, it is taken out.' : 'The join link no longer works. If it was in your calendar, it is taken out.';
  const line = o.removed ? `${o.host} took you off the invite list for this session.` : `${o.host} cancelled this session.`;
  return renderEmail(`Cancelled: ${o.title}`, {
    heading: o.title,
    struck: o.when,
    paragraphs: [line, after],
    footer: { why: `Sent by Cue for ${o.host} because this address was invited to the session.` },
  });
}
