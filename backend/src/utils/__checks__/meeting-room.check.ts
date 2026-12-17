// Standalone check for a large meeting's lock and waiting room rules (utils/meetingRoom.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/meeting-room.check.ts
//
// Asserts: shows are never gated; the seated always enter; the lock wins over the waiting room;
// the waiting list keeps one entry per person (earliest), first knock first, denial sticky;
// knock status says nothing to someone who never knocked; admit picks only people still waiting;
// patches take only the two switches; client limits are clamped.

import {
  clientLimits, entryVerdict, knockStatus, knocking, meetingRoomOf, pickAdmitted, readMeetingRoomPatch, readWaiting,
} from '../meetingRoom';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const A = 'a'.repeat(24), B = 'b'.repeat(24), C = 'c'.repeat(24);
const open = { locked: false, waitingRoom: false };
const lobby = { locked: false, waitingRoom: true };
const locked = { locked: true, waitingRoom: true };

t('a show is never gated', entryVerdict({ kind: 'show', room: locked, seated: false }) === 'enter');
t('an old session without kind is a show', entryVerdict({ kind: undefined, room: locked, seated: false }) === 'enter');
t('an open meeting seats at once', entryVerdict({ kind: 'meeting', room: open, seated: false }) === 'enter');
t('waiting room: someone new knocks', entryVerdict({ kind: 'meeting', room: lobby, seated: false }) === 'wait');
t('locked: someone new is refused', entryVerdict({ kind: 'meeting', room: locked, seated: false }) === 'locked');
t('the seated come back in even when locked', entryVerdict({ kind: 'meeting', room: locked, seated: true }) === 'enter');

t('stored settings read safely', JSON.stringify(meetingRoomOf({ locked: 'yes', waitingRoom: true })) === JSON.stringify({ locked: false, waitingRoom: true }));
t('missing settings are open', JSON.stringify(meetingRoomOf(undefined)) === JSON.stringify(open));
t('patch: both switches', JSON.stringify(readMeetingRoomPatch({ locked: true, waitingRoom: false })) === JSON.stringify({ locked: true, waitingRoom: false }));
t('patch: unknown key refused', typeof readMeetingRoomPatch({ locked: true, role: 'host' }) === 'string');
t('patch: non-boolean refused', typeof readMeetingRoomPatch({ locked: 'true' }) === 'string');
t('patch: empty refused', typeof readMeetingRoomPatch({}) === 'string');
t('patch: array refused', typeof readMeetingRoomPatch([true]) === 'string');

const list = readWaiting([
  { userId: B, name: 'Bea', at: new Date(20) },
  { userId: A, name: '  Ann  ', at: new Date(10) },
  { userId: B, name: 'Bea again', at: new Date(30), denied: true },
  { userId: 'not-an-id', name: 'x', at: new Date(1) },
  { userId: C, name: '', at: 'soon' },
  { userId: C, name: '', at: new Date(40), role: 'producer' },
]);
t('waiting list: valid entries, first knock first', list.map((w) => w.userId).join() === [A, B, C].join());
t('waiting list: names trimmed, blank is Guest', list[0].name === 'Ann' && list[2].name === 'Guest');
t('waiting list: a denial on any copy sticks', list[1].denied === true);
t('waiting list: role kept, guest by default', list[2].role === 'producer' && list[0].role === 'guest');
t('knocking leaves out the denied', knocking(list).map((w) => w.userId).join() === [A, C].join());

t('admit all takes everyone not denied', pickAdmitted(list, { all: true }).map((w) => w.userId).join() === [A, C].join());
t('admit named takes only those still waiting', pickAdmitted(list, { userIds: [B, C, 'junk'] }).map((w) => w.userId).join() === C);
t('admit with nothing named takes nobody', pickAdmitted(list, {}).length === 0);
t('admit all must be exactly true', pickAdmitted(list, { all: 'true' }).length === 0);

const ann = list[0];
t('status: seated is admitted', knockStatus({ seated: true, removed: false, entry: undefined }) === 'admitted');
t('status: waiting', knockStatus({ seated: false, removed: false, entry: ann }) === 'waiting');
t('status: denied', knockStatus({ seated: false, removed: false, entry: list[1] }) === 'denied');
t('status: removed while waiting is denied', knockStatus({ seated: false, removed: true, entry: ann }) === 'denied');
t('status: never knocked learns nothing', knockStatus({ seated: false, removed: true, entry: undefined }) === 'none');

t('limits: defaults on junk', JSON.stringify(clientLimits({ pageSize: NaN, topSpeakers: NaN })) === JSON.stringify({ pageSize: 25, topSpeakers: 5 }));
t('limits: clamped', JSON.stringify(clientLimits({ pageSize: 400, topSpeakers: 0 })) === JSON.stringify({ pageSize: 49, topSpeakers: 1 }));

if (failed) {
  process.stdout.write(`\n${failed} failed\n`);
  process.exit(1);
}
process.stdout.write('\nall passed\n');
