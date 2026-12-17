// Standalone check for the guest booking rules (utils/guestBookingRules.ts) and the pure
// parts of services/guestBooking (headshot sniffing, release PDF, booking emails).
//
//   run (from backend/):  npx tsx src/utils/__checks__/guest-booking-rules.check.ts
//
// Asserts: weekly hours are read and merged; settings ranges; questions and answers (a choice must be
// the host's); guest form; release text and signature; open slots respect hours, notice, horizon,
// buffer and busy times, in the host's zone across both DST changes (New York); session times read
// back by bookingSlot; reminders due; release status; the warning line; headshots by content only;
// the release PDF is a PDF carrying the signer; booking emails escape what people typed.

import { readFileSync } from 'node:fs';
import {
  clashes, defaultWindows, isOpenSlot, openSlots, readAnswers, readGuest, readQuestions, readReleaseText, readSignature,
  readSlotSettings, readWindows, releaseStatus, reminderDue, sessionTimes, signatureVerified, unsignedMessage, type SlotSettings,
} from '../guestBookingRules';
import { bookingSlot } from '../../services/inviteEmail';
import { zonedParts } from '../../services/social/zonedTime';
import { sniffHeadshot } from '../../services/guestBooking/headshot';
import { releasePdf } from '../../services/guestBooking/releasePdf';
import { bookingMail } from '../../services/email/templates/booking';
import { fillTemplate, RELEASE_TEMPLATE, TEMPLATE_DRAFT_MARK } from '../../services/guestBooking/releaseTemplate';
import mongoose from 'mongoose';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

const MIN = 60_000;
const HOUR = 60 * MIN;
const NY = 'America/New_York';
const base: SlotSettings = { timezone: NY, durationMin: 60, bufferMin: 15, noticeHours: 24, horizonDays: 14, windows: defaultWindows() };

// Weekly hours.
const w = readWindows([{ day: 1, from: '09:00', to: '12:00' }, { day: 1, from: '11:00', to: '17:00' }, { day: 2, from: '13:00', to: '24:00' }]);
t('overlapping blocks merge', w.ok && w.value.length === 2 && w.value[0].to === '17:00');
t('24:00 allowed as an end', w.ok && w.value[1].to === '24:00');
t('end before start refused', !readWindows([{ day: 1, from: '10:00', to: '09:00' }]).ok);
t('bad day refused', !readWindows([{ day: 7, from: '10:00', to: '11:00' }]).ok);
t('bad time refused', !readWindows([{ day: 1, from: '9:00', to: '11:00' }]).ok && !readWindows([{ day: 1, from: '24:00', to: '24:00' }]).ok);
t('not a list refused', !readWindows('09:00').ok);

// Settings.
const s1 = readSlotSettings({ durationMin: 45, bufferMin: 10, noticeHours: 2, horizonDays: 30, timezone: 'europe/berlin' }, base);
t('settings read, zone canonical', s1.ok && s1.value.durationMin === 45 && s1.value.timezone === 'Europe/Berlin');
t('odd length refused', !readSlotSettings({ durationMin: 37 }, base).ok);
t('buffer range', !readSlotSettings({ bufferMin: 121 }, base).ok && !readSlotSettings({ bufferMin: -1 }, base).ok);
t('horizon range', !readSlotSettings({ horizonDays: 0 }, base).ok && !readSlotSettings({ horizonDays: 121 }, base).ok);
t('unknown zone refused', !readSlotSettings({ timezone: 'Mars/Olympus' }, base).ok);

// Questions and answers.
let n = 0;
const q = readQuestions([{ label: 'Your website', kind: 'text' }, { label: 'Pronouns', kind: 'choice', options: ['she/her', 'he/him', 'they/them'], required: true }, { label: 'Story', kind: 'long' }], () => `qauto${n++}`);
t('questions read with made ids', q.ok && q.value.length === 3 && q.value.every((x) => /^q/.test(x.id)));
t('a choice needs two options', !readQuestions([{ label: 'Pick', kind: 'choice', options: ['one'] }], () => 'qx1').ok);
t('a question needs words', !readQuestions([{ label: '  ' }], () => 'qx1').ok);
t('at most 8 questions', !readQuestions(Array.from({ length: 9 }, (_, i) => ({ label: `Q${i}` })), (i) => `qz${i}`).ok);
if (q.ok) {
  const [site, pro, story] = q.value;
  t('answers read', (() => { const a = readAnswers(q.value, { [site.id]: 'x.io', [pro.id]: 'they/them', [story.id]: 'line1\nline2' }); return a.ok && a.value.length === 3 && a.value[2].value === 'line1\nline2'; })());
  t('required answer missing refused', !readAnswers(q.value, { [site.id]: 'x' }).ok);
  t('choice not the host\'s refused', !readAnswers(q.value, { [pro.id]: 'it/its' }).ok);
  t('object where text belongs refused', !readAnswers(q.value, { [pro.id]: { $gt: '' } }).ok);
}

// Guest, release, signature.
t('guest read, email lower-cased', (() => { const g = readGuest({ name: ' Sam  Lee ', email: 'Sam@Example.ORG', bio: 'x\u0000y' }); return g.ok && g.value.name === 'Sam Lee' && g.value.email === 'sam@example.org' && !g.value.bio.includes('\u0000'); })());
t('guest needs email', !readGuest({ name: 'Sam', email: 'nope' }).ok);
t('guest needs name', !readGuest({ name: 'S', email: 'sam@example.org' }).ok);
t('release text length', !readReleaseText('short').ok && readReleaseText('x'.repeat(100)).ok && !readReleaseText('x'.repeat(6001)).ok);
t('signature needs agree', !readSignature({ signedName: 'Sam Lee' }).ok);
t('signature needs a name', !readSignature({ agree: true, signedName: '1.' }).ok);
t('signature read', (() => { const r = readSignature({ agree: true, signedName: '  Zoë  Ng ' }); return r.ok && r.value === 'Zoë Ng'; })());

// Open slots. Monday 2027-03-08 09:00 New York is 14:00 UTC (EST); after the 14th it is 13:00 UTC (EDT).
const now = Date.UTC(2027, 2, 5, 12, 0); // Friday 07:00 New York
const slots = openSlots(base, now, []);
const wall = (ms: number) => zonedParts(ms, NY);
t('every slot inside 9-17 on a weekday', slots.length > 0 && slots.every((s) => { const p = wall(s); return p.weekday >= 1 && p.weekday <= 5 && p.hour >= 9 && p.hour + 1 <= 17; }));
t('notice respected (none within 24 h)', slots.every((s) => s >= now + 24 * HOUR));
t('horizon respected', slots.every((s) => s <= now + 14 * 24 * HOUR));
t('9:00 before DST is 14:00 UTC', slots.includes(Date.UTC(2027, 2, 8, 14, 0)));
t('9:00 after DST is 13:00 UTC', slots.includes(Date.UTC(2027, 2, 15, 13, 0)));
const busy = [{ start: Date.UTC(2027, 2, 8, 16, 0), end: Date.UTC(2027, 2, 8, 17, 0) }]; // 11:00-12:00 Monday
const withBusy = openSlots(base, now, busy);
t('busy hour taken out', !withBusy.includes(Date.UTC(2027, 2, 8, 16, 0)));
t('buffer takes the neighbours out', !withBusy.includes(Date.UTC(2027, 2, 8, 15, 0)) && !withBusy.includes(Date.UTC(2027, 2, 8, 17, 0)));
t('no buffer keeps the neighbours', openSlots({ ...base, bufferMin: 0 }, now, busy).includes(Date.UTC(2027, 2, 8, 15, 0)));
t('isOpenSlot matches the list', isOpenSlot(base, Date.UTC(2027, 2, 8, 14, 0), now, []) && !isOpenSlot(base, Date.UTC(2027, 2, 8, 14, 30), now, []));
t('clashes with buffer', clashes(100, 200, 1, [{ start: 230, end: 300 }]) && !clashes(0, 100, 0, [{ start: 100, end: 200 }]));
// Fall back: 2027-11-07 01:30 happens twice in New York; a 30-minute window from 01:00 gives no duplicates.
const fall = openSlots({ ...base, durationMin: 30, noticeHours: 0, windows: [{ day: 0, from: '00:00', to: '04:00' }] }, Date.UTC(2027, 10, 6, 12), []).filter((x) => x < Date.UTC(2027, 10, 8));
t('fall-back night: no duplicate starts', new Set(fall).size === fall.length && fall.length === 8 && fall.every((x, i) => i === 0 || x - fall[i - 1] >= 30 * MIN));
// Spring forward: 2027-03-14 02:00-03:00 does not exist in New York.
const spring = openSlots({ ...base, durationMin: 30, noticeHours: 0, windows: [{ day: 0, from: '01:00', to: '04:00' }] }, Date.UTC(2027, 2, 13, 12), []).filter((x) => x < Date.UTC(2027, 2, 15));
t('spring-forward night: skipped wall times left out', spring.every((s) => wall(s).hour !== 2) && spring.length === 4);

// Session times round trip through bookingSlot.
for (const start of [Date.UTC(2027, 2, 8, 14, 0), Date.UTC(2027, 2, 15, 13, 0), Date.UTC(2027, 6, 1, 3, 30)]) {
  const tm = sessionTimes(start, 60, NY);
  const back = bookingSlot(tm.date, tm.startTime, tm.endTime, NY);
  t(`session times round trip ${new Date(start).toISOString()}`, back?.start === start && back?.end === start + HOUR);
}
const late = sessionTimes(Date.UTC(2027, 2, 9, 4, 30), 60, NY); // 23:30 New York, ends 00:30 next day
const lateBack = bookingSlot(late.date, late.startTime, late.endTime, NY);
t('crossing midnight round trip', lateBack?.end === Date.UTC(2027, 2, 9, 5, 30));

// Reminders, status, warning.
t('reminder day', reminderDue(now + 20 * HOUR, now) === 'day' && reminderDue(now + 25 * HOUR, now) === null);
t('reminder hour', reminderDue(now + 50 * MIN, now) === 'hour' && reminderDue(now - 1, now) === null && reminderDue(now + 90 * MIN, now) === null);
t('release status', releaseStatus({ formId: null }) === 'none' && releaseStatus({ formId: 'f' }) === 'unsigned'
  && releaseStatus({ formId: 'f', currentVersion: 2, signedVersion: 2 }) === 'signed' && releaseStatus({ formId: 'f', currentVersion: 3, signedVersion: 2 }) === 'signed-older');
t('booking-form signature unverified until the emailed link is used', !signatureVerified('booking', null) && signatureVerified('booking', new Date()) && signatureVerified('greenroom', null) && signatureVerified('link', undefined));
t('unverified shows as its own status', releaseStatus({ formId: 'f', currentVersion: 1, signedVersion: 1, verified: false }) === 'signed-unverified');
t('warning one', unsignedMessage(['Sam']) === 'Sam has not signed your guest release yet. Recording anyway.');
t('warning three', unsignedMessage(['A', 'B', 'C']).startsWith('A, B and C have'));
t('no warning for nobody', unsignedMessage([]) === '');

// Headshots by content.
const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', Buffer.from('789c6300010000050001', 'hex')), chunk('IEND', Buffer.alloc(0))]);
t('png accepted', sniffHeadshot(png)?.ext === 'png');
t('truncated png refused', sniffHeadshot(png.subarray(0, 40)) === null);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.alloc(14), Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x10, 0x00, 0x10, 0x03]), Buffer.alloc(20)]);
t('jpeg accepted', sniffHeadshot(jpeg)?.ext === 'jpg');
t('svg refused', sniffHeadshot(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')) === null);
t('gif refused', sniffHeadshot(Buffer.from('GIF89a\u0001\u0000\u0001\u0000\u0000\u0000\u0000\u0000\u0000\u0000')) === null);
t('html named as png refused', sniffHeadshot(Buffer.from('<html><body>hi</body></html>')) === null);

// Release template, PDF, emails.
t('template marked as a draft and filled', RELEASE_TEMPLATE.startsWith(TEMPLATE_DRAFT_MARK) && !fillTemplate(RELEASE_TEMPLATE, { show: 'Tape', host: 'Maya' }).includes('{host}'));
const unverifiedPdf = releasePdf({ show: 'Tape', host: 'Maya', verified: false, sig: { formName: 'R', version: 1, text: 'x'.repeat(50), textSha256: 'a'.repeat(64), signedName: 'Sam', guestEmail: 's@x.io', signedAt: new Date(0), via: 'booking', bookingId: new mongoose.Types.ObjectId() } });
t('pdf says when the email was not verified', unverifiedPdf.toString('latin1').includes(Buffer.from('NOT VERIFIED', 'latin1').toString('hex')));
const pdf = releasePdf({ show: 'Tape', host: 'Maya', verified: true, sig: { formName: 'Guest release', version: 2, text: 'I agree. '.repeat(600), textSha256: 'ab'.repeat(32), signedName: 'Sam (Lee)', guestEmail: 'sam@example.org', signedAt: new Date(Date.UTC(2027, 0, 1)), country: 'DE', via: 'greenroom', bookingId: new mongoose.Types.ObjectId() } });
const pdfText = pdf.toString('latin1');
t('pdf is a pdf', pdfText.startsWith('%PDF-1.4') && pdfText.trimEnd().endsWith('%%EOF'));
t('pdf carries the signer as hex (no raw parentheses)', pdfText.includes(Buffer.from('Signed by: Sam (Lee)', 'latin1').toString('hex')) && !pdfText.includes('Sam (Lee)'));
const evil = '<img src=x onerror=alert(1)>';
const mail = bookingMail({ kind: 'confirmed', to: 'host', show: evil, host: evil, guest: evil, when: 'Tuesday', link: 'https://app.example/studio/x', guestsLink: 'https://app.example/g', topics: evil });
t('booking email escapes what people typed', !mail.html.includes(evil) && mail.html.includes('&lt;img'));
const guestMail = bookingMail({ kind: 'reminder-hour', to: 'guest', show: 'Tape', host: 'Maya', guest: 'Sam', when: 'Tuesday', link: 'https://app.example/join/x?b=t', manageLink: 'https://app.example/booking/t', releaseDue: true });
t('guest reminder has manage + release links', guestMail.html.includes('/booking/t') && guestMail.text.includes('Sign the guest release'));
t('rules file has no console', !readFileSync(`${__dirname}/../guestBookingRules.ts`, 'utf8').includes('console.'));

process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
