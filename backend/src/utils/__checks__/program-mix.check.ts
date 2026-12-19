// The program mix (utils/programMix.ts) and who receives it (services/stageView.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/program-mix.check.ts

import { applyMixChange, DEFAULT_MIX, levelOf, mirrorMix, normalizeMix, readMixChange, type MixChange } from '../programMix';
import { guestStageView, roomMirror } from '../../services/stageView';
import type { StageState } from '../../services/stageState';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`ok   ${name}\n`); } else { fail++; process.stdout.write(`FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const HOST = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const GUEST = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const BACK = 'cccccccccccccccccccccccc';
const known = new Set([HOST, GUEST, BACK]);

const n = normalizeMix({ people: { [GUEST]: { gain: 5, muted: 'yes' }, nope: { gain: 0.5 }, [HOST]: { gain: 1 } }, master: { gain: -2 }, extra: 1 });
check(n.people[GUEST]?.gain === 2 && n.people[GUEST]?.muted === false, 'a person is clamped to 200%, mute only by true', n.people[GUEST]);
check(!('nope' in n.people) && !(HOST in n.people), 'bad ids and unity people are dropped', n.people);
check(n.master.gain === 0 && n.board.gain === 1 && n.music.gain === 1, 'buses clamped, missing ones at unity', n);
check(normalizeMix(null).master.gain === 1, 'nothing stored = unity');

const c = readMixChange({ target: 'person', person: GUEST, gain: 0.25 }) as MixChange;
check(typeof c === 'object' && c.target.kind === 'person', 'a person change reads');
check(typeof readMixChange({ target: 'person', person: '$where' }) === 'string', 'a bad person id is refused');
check(typeof readMixChange({ target: 'master' }) === 'string', 'a change of nothing is refused');
check(typeof readMixChange({ target: 'board', gain: -1 }) === 'string', 'a negative level is refused');
check(typeof readMixChange({ target: 'music', muted: 'on' }) === 'string', 'mute must be a boolean');

const m1 = applyMixChange(DEFAULT_MIX, c, known);
check(typeof m1 === 'object' && m1.people[GUEST]?.gain === 0.25, 'the guest is lowered', m1);
const m2 = applyMixChange(DEFAULT_MIX, { target: { kind: 'person', id: 'dddddddddddddddddddddddd' }, gain: 0.5 }, known);
check(typeof m2 === 'string', 'someone not in the session cannot be set');
const m3 = applyMixChange(m1 as typeof DEFAULT_MIX, { target: { kind: 'person', id: GUEST }, gain: 1 }, known);
check(typeof m3 === 'object' && !(GUEST in m3.people), 'back to unity leaves the list');
const m4 = applyMixChange(DEFAULT_MIX, { target: { kind: 'master' }, gain: 9 }, known);
check(typeof m4 === 'object' && m4.master.gain === 1.5, 'master clamped to 150%');
check(levelOf({ gain: 0.7, muted: true }) === 0 && levelOf(undefined) === 1, 'muted plays at 0, unknown at 1');

const mix = { ...DEFAULT_MIX, people: { [GUEST]: { gain: 0.25, muted: false }, [BACK]: { gain: 0, muted: true } } };
check(!(BACK in mirrorMix(mix, [HOST, GUEST]).people), 'the renderer gets people on stage only');

const state = {
  sessionId: 's', hostId: HOST, stage: [HOST, GUEST], order: [HOST, GUEST], looks: {}, producers: [], talks: [], talkback: [], scene: null,
  guestCan: { screen: true, chat: true, unmute: true }, mayUnmute: [], show: { goal: { on: false, label: '', current: 0, target: 0 }, ticker: { on: false, text: '' }, lowerThird: null, titles: {} },
  serverNow: 0, next: null, needConsent: [], rehearsal: false, hands: [], spotlight: null, presenters: [], mix,
} as unknown as StageState;
check(guestStageView(state, GUEST).mix === undefined, 'a guest never receives the mix (without mix-minus)');
const minus = guestStageView({ ...state, mixMinus: true }, GUEST).mix;
check(!!minus && !(BACK in minus.people) && minus.people[GUEST]?.gain === 0.25, 'with mix-minus a guest gets the on-stage levels only (as the room metadata has)');
const mirror = roomMirror(state, null, null) as { mix?: { people: Record<string, unknown> } };
check(Boolean(mirror.mix?.people[GUEST]) && !mirror.mix?.people[BACK], 'room metadata carries the on-stage mix for the renderer');

process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
