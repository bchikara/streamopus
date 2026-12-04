// Standalone check for the webinar waiting room rules (utils/waitingRoomRules.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/waiting-room.check.ts
//
// Asserts: defaults for webinars made before the feature, clamping of the opening time and
// volume, music choices (bed, upload needs a sound, unknown kinds refused), merging a change over
// what is stored, when the scene opens, when registrants may chat (pre-show on/off, streaming,
// cancelled, after the booked end, chat off) and the calm refusal lines. Needs nothing running.

import {
  WAITING_DEFAULTS, audienceChatOpen, chatClosedMessage, waitingOpen, waitingOpensAt, waitingRoomOf, waitingRoomPatch,
} from '../waitingRoomRules';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const MIN = 60_000;
const SOUND = 'a'.repeat(24);

const d = waitingRoomOf(undefined);
check(d.opensMin === 15 && d.chat && d.music.kind === 'bed' && d.music.bed === 'calm' && d.music.volume === 40, 'defaults for older webinars', d);
check(JSON.stringify(waitingRoomOf({})) === JSON.stringify(WAITING_DEFAULTS), 'empty stored = defaults');
check(waitingRoomOf({ opensMin: 1 }).opensMin === 5 && waitingRoomOf({ opensMin: 999 }).opensMin === 120, 'opening time clamped to 5..120');
check(waitingRoomOf({ music: { volume: 250 } }).music.volume === 100 && waitingRoomOf({ music: { volume: -3 } }).music.volume === 0, 'volume clamped');
check(waitingRoomOf({ music: { kind: 'upload' } }).music.kind === 'none', 'an upload without a sound plays nothing');
check(waitingRoomOf({ music: { kind: 'upload', soundId: SOUND } }).music.kind === 'upload', 'an upload with a sound plays it');
check(waitingRoomOf({ music: { bed: 'polka' } }).music.bed === 'calm', 'unknown bed falls back');

const p1 = waitingRoomPatch({ opensMin: 30, music: { bed: 'lofi' } }, { chat: false, music: { volume: 70 } });
check(typeof p1 !== 'string' && p1.opensMin === 30 && p1.music.bed === 'lofi' && p1.music.volume === 70 && !p1.chat, 'a change merges over what is stored', p1);
check(typeof waitingRoomPatch({ music: { kind: 'radio' } }, null) === 'string', 'unknown music kind refused');
check(typeof waitingRoomPatch({ music: { bed: 'polka' } }, null) === 'string', 'unknown bed refused');
check(typeof waitingRoomPatch({ music: { kind: 'upload' } }, null) === 'string', 'upload without a sound refused');
const p2 = waitingRoomPatch({ music: { kind: 'upload' } }, { music: { soundId: SOUND } });
check(typeof p2 !== 'string' && p2.music.kind === 'upload' && p2.music.soundId === SOUND, 'upload keeps the stored sound');
check(typeof waitingRoomPatch('x', null) === 'string', 'not an object refused');

const start = Date.UTC(2026, 11, 3, 15);
const s15 = { opensMin: 15 };
check(waitingOpensAt(start, s15) === start - 15 * MIN, 'opens 15 min before');
check(!waitingOpen({ state: 'upcoming', start, now: start - 16 * MIN, settings: s15 }), 'closed before it opens');
check(waitingOpen({ state: 'upcoming', start, now: start - 15 * MIN, settings: s15 }), 'open at the opening minute');
check(waitingOpen({ state: 'upcoming', start, now: start + 5 * MIN, settings: s15 }), 'still open when the host starts late');
check(!waitingOpen({ state: 'live', start, now: start, settings: s15 }), 'never once live');
check(!waitingOpen({ state: 'ended', start, now: start, settings: s15 }), 'never once ended');

const base = { chatOn: true, preShow: true, streaming: false, cancelled: false, start, slotEnd: start + 60 * MIN, settings: s15 };
check(!audienceChatOpen({ ...base, now: start - 20 * MIN }), 'no chat before the room opens');
check(audienceChatOpen({ ...base, now: start - 10 * MIN }), 'pre-show chat in the waiting room');
check(!audienceChatOpen({ ...base, preShow: false, now: start - 10 * MIN }), 'no pre-show chat when the host turned it off');
check(audienceChatOpen({ ...base, preShow: false, streaming: true, now: start }), 'live chat while streaming');
check(audienceChatOpen({ ...base, streaming: true, now: start + 120 * MIN }), 'live chat past the booked end while still streaming');
check(!audienceChatOpen({ ...base, now: start + 61 * MIN }), 'closed after the booked end when not streaming');
check(!audienceChatOpen({ ...base, chatOn: false, streaming: true, now: start }), 'chat off means off');
check(!audienceChatOpen({ ...base, cancelled: true, now: start - 5 * MIN }), 'a cancelled event has no chat');

check(chatClosedMessage({ chatOn: false, preShow: true, now: start, start, settings: s15 }) === 'Chat is off for this event.', 'off line');
check(/15 minutes before/.test(chatClosedMessage({ chatOn: true, preShow: true, now: start - 30 * MIN, start, settings: s15 })), 'opens-at line');
check(chatClosedMessage({ chatOn: true, preShow: false, now: start - 5 * MIN, start, settings: s15 }) === 'Chat opens when the show starts.', 'no pre-show line');

process.stdout.write(`waiting-room: ${pass} passed, ${fail} failed\n`);
if (fail) process.exit(1);
