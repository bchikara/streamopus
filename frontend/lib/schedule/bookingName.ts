/**
 * The name a booking gets when none is typed (tracker ux-bulk-quick-wins):
 * Google Calendar and Calendly fill the title from who is coming ("Sam and
 * you"), so the name box is optional. "<Show> with Sam", "Recording with Sam
 * and Alex", else the day and time: "Recording, Fri 3 pm". Pure; checked by
 * lib/schedule/__checks__/booking-name.check.mjs.
 */

/** "sam.lee@x.com" -> "Sam Lee"; digits and separators dropped; '' when nothing is left. */
export function guestName(email: string): string {
  const local = email.split('@')[0] ?? '';
  return local.split(/[._+\-]+/).map((w) => w.replace(/\d+/g, '')).filter(Boolean).slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

function guestsPhrase(emails: ReadonlyArray<string>): string {
  const names = emails.map(guestName).filter(Boolean);
  if (!names.length) return '';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]} and ${names.length - 1} others`;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Fri 3 pm", "Mon 10:30 am" from a YYYY-MM-DD day and an HH:MM start (the booking's own zone). */
export function whenPhrase(date: string, start: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = start.split(':').map(Number);
  if (![y, m, d, h, mi].every(Number.isFinite)) return '';
  const day = DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${day} ${hour}${mi ? `:${String(mi).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

export interface NameInput { kind: 'show' | 'meeting'; showName?: string; guests: ReadonlyArray<string>; date: string; start: string }

export function defaultBookingName(i: NameInput): string {
  const lead = i.showName?.trim() || (i.kind === 'meeting' ? 'Meeting' : 'Recording');
  const who = guestsPhrase(i.guests);
  const text = who ? `${lead} with ${who}` : `${lead}, ${whenPhrase(i.date, i.start)}`.replace(/, $/, '');
  return text.slice(0, 120);
}
