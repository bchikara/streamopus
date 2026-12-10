// Standalone check for webinar registration rules (utils/webinarRules.ts), watch tokens
// (utils/watchToken.ts), the live embed (utils/watchEmbed.ts), the calendar file and CSV
// (services/webinarIcs.ts) and the registrant emails (services/webinarEmails.ts).
//
//   run (from backend/):  npx tsx src/services/__checks__/webinar.check.ts
//
// Asserts: custom field config and answers (text, choice, checkbox; required/optional; limits),
// capacity and closed/ended states, reminder timing for default and custom offsets across time
// zones and daylight saving, no reminder twice for the same start but again after a move,
// late registrants skipping earlier reminders, the live and replay emails, replay expiry,
// retention, token derivation and hashing, PUBLISH .ics with folding, CSV formula defusing,
// and the unsubscribe link in every email. Needs nothing running.

import {
  DEFAULT_OFFSETS, dueReminders, liveEmailDue, normalEmail, registrantsDeleteAt, registrationState, reminderKey, reminderLead,
  replayAccess, sanitizeCapacity, sanitizeFields, sanitizeOffsets, validateAnswers, wantsReminder, watchState, type WebinarField,
} from '../../utils/webinarRules';
import { hashWatchToken, looksLikeToken, newNonce, watchToken, TOKEN_LENGTH } from '../../utils/watchToken';
import { liveView, sanitizeWatchUrl, youtubeId } from '../../utils/watchEmbed';
import { csvCell, googleCalendarLink, registrantsCsv, webinarIcs } from '../webinarIcs';
import { inkOn, webinarMail } from '../webinarEmails';
import { bookingSlot } from '../inviteEmail';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const MIN = 60000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;

// Fields.
const fields = sanitizeFields([
  { id: 'company', label: 'Company', type: 'text', required: true },
  { id: 'role', label: 'Role', type: 'choice', required: false, options: ['Host', 'Producer', 'Host', ' '] },
  { id: 'news', label: 'Send me the newsletter', type: 'checkbox', required: false },
  { id: 'terms', label: 'I accept the code of conduct', type: 'checkbox', required: true },
]) as WebinarField[];
check(Array.isArray(fields) && fields.length === 4, 'four fields kept', fields);
check(fields[1].options.join('|') === 'Host|Producer', 'choices deduped and blanks dropped', fields[1].options);
check(sanitizeFields([{ label: 'Pick', type: 'choice', options: ['Only one'] }]) === '"Pick" needs at least two choices.', 'a choice needs two options');
check(sanitizeFields([{ label: '   ', type: 'text' }]) === 'Every question needs a label.', 'a label is required');
check(typeof sanitizeFields(new Array(16).fill({ label: 'x' })) === 'string', 'more than fifteen questions refused');
const dupIds = sanitizeFields([{ id: 'a', label: 'One' }, { id: 'a', label: 'Two' }]) as WebinarField[];
check(dupIds[0].id !== dupIds[1].id, 'duplicate field ids made unique', dupIds.map((f) => f.id));
check(sanitizeFields([{ label: 'x', type: 'weird' }]) instanceof Array && (sanitizeFields([{ label: 'x', type: 'weird' }]) as WebinarField[])[0].type === 'text', 'unknown type becomes text');

const good = validateAnswers(fields, { company: ' Acme ', role: 'Producer', news: false, terms: true, extra: 'ignored' });
check(good.ok && good.answers.map((a) => a.value).join('|') === 'Acme|Producer|No|Yes', 'answers trimmed, checkboxes Yes/No, unknown keys ignored', good);
const noCompany = validateAnswers(fields, { terms: true });
check(!noCompany.ok && noCompany.fieldId === 'company', 'required text missing is refused', noCompany);
const badChoice = validateAnswers(fields, { company: 'A', role: 'Admin', terms: true });
check(!badChoice.ok && badChoice.fieldId === 'role', 'a choice outside the options is refused', badChoice);
const noTerms = validateAnswers(fields, { company: 'A' });
check(!noTerms.ok && noTerms.fieldId === 'terms', 'required checkbox unticked is refused', noTerms);
const optional = validateAnswers(fields, { company: 'A', terms: 'on' });
check(optional.ok && optional.answers[1].value === '', 'optional choice can be empty');
check(!validateAnswers(fields, { company: 'x'.repeat(501), terms: true }).ok, 'answers over 500 characters refused');
check(normalEmail(' Sam@Example.TEST ') === 'sam@example.test' && normalEmail('not-an-email') === null && normalEmail(42) === null, 'email normalised or refused');

// Capacity and states.
const base = { open: true, capacity: 2, registered: 1, slotStart: 2 * DAY - HOUR, slotEnd: 2 * DAY, status: 'scheduled', now: DAY, wentOnAir: false };
check(registrationState(base) === 'open', 'open with a seat left');
check(registrationState({ ...base, registered: 2 }) === 'full', 'full at capacity');
check(registrationState({ ...base, capacity: null, registered: 9999 }) === 'open', 'no capacity means no limit');
check(registrationState({ ...base, open: false }) === 'closed', 'host closed it');
check(registrationState({ ...base, now: 3 * DAY }) === 'ended', 'ended after the show');
check(registrationState({ ...base, status: 'cancelled' }) === 'cancelled', 'cancelled show');
check(registrationState({ ...base, status: 'ended' }) === 'open', 'an ended status left by a test visit before the start keeps registration open');
check(registrationState({ ...base, status: 'ended', wentOnAir: true }) === 'ended', 'ended early after really going live closes registration');
check(registrationState({ ...base, status: 'ended', now: 2 * DAY - 30 * MIN }) === 'ended', 'ended after the booked start closes registration');
check(sanitizeCapacity(0) === null && sanitizeCapacity(12.7) === 12 && sanitizeCapacity('5') === null, 'capacity sanitised');

// Reminder schedule.
check(sanitizeOffsets(undefined).join() === DEFAULT_OFFSETS.join(), 'default offsets: week, day, hour');
check(sanitizeOffsets([60, 5, 60, 1440 * 40, 30, 90.4]).join() === '90,60,30', 'custom offsets deduped, range-limited, sorted', sanitizeOffsets([60, 5, 60, 1440 * 40, 30, 90.4]));
// A show at 10:00 New York on 2026-11-02 (the day after US DST ends): 15:00 UTC.
const ny = bookingSlot('2026-11-02', '10:00', '11:00', 'America/New_York');
check(ny !== null && ny.start === Date.UTC(2026, 10, 2, 15, 0), 'New York start after DST ends is 15:00 UTC', ny);
const kol = bookingSlot('2026-11-02', '10:00', '11:00', 'Asia/Kolkata');
check(kol !== null && kol.start === Date.UTC(2026, 10, 2, 4, 30), 'Kolkata start is 04:30 UTC', kol);
const start = (ny as { start: number }).start;
check(dueReminders({ start, now: start - 7 * DAY + MIN, offsets: DEFAULT_OFFSETS }).join() === '10080', 'week reminder due just after its moment');
check(dueReminders({ start, now: start - 7 * DAY - MIN, offsets: DEFAULT_OFFSETS }).length === 0, 'nothing before the week moment');
check(dueReminders({ start, now: start - 2 * DAY, offsets: DEFAULT_OFFSETS }).length === 0, 'week reminder not sent with two days left');
check(dueReminders({ start, now: start - 23 * HOUR, offsets: DEFAULT_OFFSETS }).join() === '1440', 'day reminder 23 hours before');
check(dueReminders({ start, now: start - 50 * MIN, offsets: DEFAULT_OFFSETS }).join() === '60', 'hour reminder 50 minutes before');
check(dueReminders({ start, now: start - 20 * MIN, offsets: DEFAULT_OFFSETS }).length === 0, 'hour reminder not sent with 20 minutes left');
check(dueReminders({ start, now: start + MIN, offsets: DEFAULT_OFFSETS }).length === 0, 'nothing after the start');
check(dueReminders({ start, now: start - 14 * MIN, offsets: [15] }).join() === '15', 'custom 15-minute reminder');
const sent = { [reminderKey(1440)]: start };
check(dueReminders({ start, now: start - 23 * HOUR, offsets: DEFAULT_OFFSETS, sent }).length === 0, 'no double send for the same start');
check(dueReminders({ start: start + DAY, now: start + DAY - 23 * HOUR, offsets: DEFAULT_OFFSETS, sent }).join() === '1440', 'sent again after the show moved');
// Every minute tick over the last 8 days sends each reminder exactly once.
const fired: number[] = []; const claims: Record<string, number> = {};
for (let t = start - 8 * DAY; t < start + HOUR; t += MIN) {
  for (const off of dueReminders({ start, now: t, offsets: DEFAULT_OFFSETS, sent: claims })) { claims[reminderKey(off)] = start; fired.push(off); }
}
check(fired.join() === '10080,1440,60', 'a minute-by-minute run sends week, day, hour once each', fired);
check(wantsReminder(start - 8 * DAY, start, 10080) && !wantsReminder(start - 3 * DAY, start, 10080), 'late registrant skips the week reminder');
check(reminderLead(10080) === 'in one week' && reminderLead(1440) === 'tomorrow' && reminderLead(60) === 'in one hour' && reminderLead(90) === 'in 90 minutes' && reminderLead(2880) === 'in 2 days', 'reminder wording');

// Live and replay.
const end = start + HOUR;
check(liveEmailDue({ live: true, enabled: true, sentFor: null, start, end, now: start }), 'live email when streaming');
check(!liveEmailDue({ live: true, enabled: true, sentFor: start, start, end, now: start }), 'live email only once per start');
check(!liveEmailDue({ live: false, enabled: true, start, end, now: start }) && !liveEmailDue({ live: true, enabled: false, start, end, now: start }), 'no live email when not live or turned off');
const ra = replayAccess({ endedAt: end, expiresDays: 7, now: end + 6 * DAY });
check(ra.open && ra.expiresAt === end + 7 * DAY, 'replay open within 7 days', ra);
check(!replayAccess({ endedAt: end, expiresDays: 7, now: end + 7 * DAY }).open, 'replay closed at 7 days');
check(replayAccess({ endedAt: end, expiresDays: null, now: end + 400 * DAY }).open, 'no expiry when unset');
const ws = { status: 'scheduled', live: false, slotStart: start, slotEnd: end, now: start - HOUR, wentOnAir: false, replayEnabled: true, replayReady: false, replayOpen: true };
check(watchState(ws) === 'upcoming' && watchState({ ...ws, live: true }) === 'live', 'upcoming, then live');
check(watchState({ ...ws, now: end + MIN }) === 'ended' && watchState({ ...ws, now: end + MIN, replayReady: true }) === 'replay', 'ended, then replay when ready');
check(watchState({ ...ws, status: 'ended', now: end + MIN, replayReady: true, replayOpen: false }) === 'expired', 'expired replay');
check(watchState({ ...ws, status: 'ended' }) === 'upcoming', 'a test visit\'s ended status before the start leaves the watch page upcoming');
check(watchState({ ...ws, status: 'ended', wentOnAir: true }) === 'ended', 'ended early after going live is ended');
check(registrantsDeleteAt({ endedAt: end, retentionDays: 30, exported: false }) === end + 30 * DAY && registrantsDeleteAt({ endedAt: end, retentionDays: 30, exported: true }) === null, 'retention: 30 days unless exported');

// Tokens.
const nonce = newNonce();
const token = watchToken('secret-a', nonce);
check(token.length === TOKEN_LENGTH && looksLikeToken(token), 'token is 43 base64url characters', token.length);
check(watchToken('secret-a', nonce) === token, 'token rebuilt from the nonce');
check(watchToken('secret-b', nonce) !== token && watchToken('secret-a', newNonce()) !== token, 'different secret or nonce, different token');
check(/^[0-9a-f]{64}$/.test(hashWatchToken(token)) && hashWatchToken(token) !== token && !hashWatchToken(token).includes(nonce), 'stored hash is SHA-256 hex, not the token');
check(!looksLikeToken(`${token}x`) && !looksLikeToken({ $ne: '' }) && !looksLikeToken('../../etc'), 'malformed tokens refused before lookup');

// Embed.
check(youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1') === 'dQw4w9WgXcQ' && youtubeId('https://youtu.be/dQw4w9WgXcQ') === 'dQw4w9WgXcQ' && youtubeId('https://youtube.com/live/dQw4w9WgXcQ?si=x') === 'dQw4w9WgXcQ', 'YouTube ids from watch, share and live links');
check(youtubeId('https://evil.example/watch?v=dQw4w9WgXcQ') === null, 'not YouTube, no id');
check(liveView('https://youtu.be/dQw4w9WgXcQ', [])?.embedUrl === 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1', 'YouTube embeds');
const tw = liveView('https://www.twitch.tv/somechannel', []);
check(!tw?.embedUrl && tw?.linkUrl === 'https://www.twitch.tv/somechannel' && tw.platform === 'Twitch', 'other platforms are a link', tw);
check(liveView(undefined, ['custom', 'youtube'])?.platform === 'YouTube' && liveView(undefined, []) === null, 'platform from the setup when no address');
check(sanitizeWatchUrl('javascript:alert(1)') === '' && sanitizeWatchUrl('http://x.test') === '', 'only https watch addresses');

// Calendar file and Google link.
const ev = { uid: 'webinar-abc', title: 'Launch; Q&A, live', start: Date.UTC(2026, 11, 1, 15), end: Date.UTC(2026, 11, 1, 16), url: 'https://cue.example/watch/tok', description: 'Bring questions', stamp: Date.UTC(2026, 10, 25) };
const ics = webinarIcs(ev);
const unfold = ics.replace(/\r\n /g, '');
check(/\r\nMETHOD:PUBLISH\r\n/.test(ics) && /\r\nUID:webinar-abc@cue\r\n/.test(ics), 'PUBLISH with a stable UID');
check(/\r\nDTSTART:20261201T150000Z\r\nDTEND:20261201T160000Z\r\n/.test(ics), 'UTC start and end');
check(/\r\nSUMMARY:Launch\\; Q&A\\, live\r\n/.test(unfold), 'summary escaped');
check(/DESCRIPTION:Bring questions\\n\\nWatch: https:\/\/cue\.example\/watch\/tok/.test(unfold), 'watch link in the description');
check(ics.split('\r\n').every((l) => Buffer.byteLength(l, 'utf8') <= 75) && ics.endsWith('END:VCALENDAR\r\n'), 'folded and CRLF-terminated');
const g = new URL(googleCalendarLink(ev));
check(g.searchParams.get('dates') === '20261201T150000Z/20261201T160000Z' && g.searchParams.get('location') === ev.url, 'Google link dates and location');

// CSV.
check(csvCell('=HYPERLINK("x")') === '"\'=HYPERLINK(""x"")"' && csvCell('plain') === '"plain"', 'formulas defused, quotes doubled');
const csv = registrantsCsv(fields, [{ name: 'Sam', email: 'sam@example.test', registeredAt: new Date(Date.UTC(2026, 10, 20, 9, 5)), answers: good.ok ? good.answers : [], unsubscribed: true }]);
check(csv.split('\r\n')[0] === '"Name","Email","Registered (UTC)","Company","Role","Send me the newsletter","I accept the code of conduct","Emails"', 'CSV header from the fields', csv.split('\r\n')[0]);
check(csv.split('\r\n')[1] === '"Sam","sam@example.test","2026-11-20 09:05","Acme","Producer","No","Yes","Unsubscribed"', 'CSV row', csv.split('\r\n')[1]);

// Emails.
for (const kind of ['confirm', 'reminder', 'live', 'replay'] as const) {
  const m = webinarMail({ kind, host: 'Vee <b>', title: 'Launch', name: 'Sam', when: 'Tuesday', watchLink: 'https://cue.example/watch/t', unsubscribeLink: 'https://cue.example/watch/t?unsubscribe=1', lead: 'tomorrow' });
  check(m.html.includes('https://cue.example/watch/t?unsubscribe=1') && m.text.includes('?unsubscribe=1'), `${kind}: unsubscribe link in html and text`);
  check(!m.html.includes('Vee <b>') && m.html.includes('Vee &lt;b&gt;'), `${kind}: host name escaped`);
}
check(webinarMail({ kind: 'reminder', host: 'h', title: 'Launch', name: 'n', when: 'w', watchLink: 'l', unsubscribeLink: 'u', lead: 'tomorrow' }).subject === 'Tomorrow: Launch', 'reminder subject');
check(inkOn('#C7F000') === '#000000' && inkOn('#1A237E') === '#FFFFFF', 'button text contrast on the brand accent');

process.stdout.write(`webinar: ${pass} passed, ${fail} failed\n`);
if (fail) process.exit(1);
