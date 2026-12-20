// Run: node --experimental-strip-types lib/schedule/__checks__/booking-name.check.mjs
// The name a booking gets when none is typed.
const N = await import('../bookingName.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`); };

t('guest name from the address', N.guestName('sam.lee@x.com') === 'Sam Lee' && N.guestName('ALEX@x.com') === 'Alex');
t('digits and separators dropped', N.guestName('j_doe-99@x.com') === 'J Doe' && N.guestName('12345@x.com') === '');
t('when: whole hour', N.whenPhrase('2026-12-25', '15:00') === 'Fri 3 pm', N.whenPhrase('2026-12-25', '15:00'));
t('when: minutes, morning, noon, midnight', N.whenPhrase('2026-12-21', '10:30') === 'Mon 10:30 am' && N.whenPhrase('2026-12-21', '12:00') === 'Mon 12 pm' && N.whenPhrase('2026-12-21', '00:05') === 'Mon 12:05 am');
const base = { kind: 'show', guests: [], date: '2026-12-25', start: '15:00' };
t('show and guest', N.defaultBookingName({ ...base, showName: 'Build Weekly', guests: ['sam@x.com'] }) === 'Build Weekly with Sam');
t('guest only', N.defaultBookingName({ ...base, guests: ['sam@x.com', 'alex.k@y.com'] }) === 'Recording with Sam and Alex K');
t('three guests', N.defaultBookingName({ ...base, guests: ['a@x.com', 'b@x.com', 'c@x.com'] }) === 'Recording with A and 2 others');
t('nobody: the day and time', N.defaultBookingName(base) === 'Recording, Fri 3 pm');
t('a meeting says so', N.defaultBookingName({ ...base, kind: 'meeting' }) === 'Meeting, Fri 3 pm');
t('show, no guest', N.defaultBookingName({ ...base, showName: 'Build Weekly' }) === 'Build Weekly, Fri 3 pm');
t('an unreadable guest falls back to the time', N.defaultBookingName({ ...base, guests: ['123@x.com'] }) === 'Recording, Fri 3 pm');
t('never longer than the name box', N.defaultBookingName({ ...base, showName: 'x'.repeat(200) }).length === 120);

process.stdout.write(fail ? `\n${fail} FAILED\n` : '\nall passed\n');
process.exit(fail ? 1 : 0);
