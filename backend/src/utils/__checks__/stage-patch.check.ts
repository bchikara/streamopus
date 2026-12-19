// Standalone check: a meeting's stage state as small changes (utils/stagePatch.ts, services/stagePatches.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/stage-patch.check.ts
//
// Output equivalence: for a run of real changes (hands up and down, Mute all, ask to unmute, spotlight on
// and off, a private talk, the rules, the scene going away), applying each patch to the copy a socket holds
// gives exactly the copy the old code sent whole: the crew's state and every guest's own projection
// (services/stageView.ts guestStageView), after the JSON trip over the socket. A patch carries only what
// changed; nothing but the clock changing sends nothing; copy numbers move on per process.

import { applyStagePatch, diffStage, nextRev, type StageLike } from '../stagePatch';
import { guestStageView } from '../../services/stageView';
import type { StageState } from '../../services/stageState';
import { DEFAULT_SHOW } from '../showState';
import type { Scene } from '../sceneSchema';
import type { BrandKit } from '../brandSchema';

let failed = 0;
const t = (name: string, ok: boolean, detail?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${!ok && detail !== undefined ? ` ${JSON.stringify(detail)}` : ''}\n`);
};

/** What a socket ends up holding: the JSON trip, keys in a fixed order. */
function canon(v: unknown): string {
  const sort = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(sort);
    if (x && typeof x === 'object') return Object.fromEntries(Object.keys(x).sort().map((k) => [k, sort((x as Record<string, unknown>)[k])]));
    return x;
  };
  return JSON.stringify(sort(JSON.parse(JSON.stringify(v))));
}

const host = 'h1', sam = 'g-sam', ana = 'g-ana', pat = 'p-pat';
const scene = (id: string) => ({ id, name: `Scene ${id}`, layers: [] }) as unknown as Scene;
const brand = { name: 'Brand' } as unknown as BrandKit;
const start: StageState = {
  sessionId: 's1', hostId: host, stage: [host], order: [host], looks: {}, producers: [pat], talks: [], talkback: [],
  scene: { setupId: 'setup', setupName: 'Setup', sceneId: 'a', scenes: [scene('a')], active: scene('a'), brand },
  guestCan: { screen: true, chat: true, unmute: true }, mayUnmute: [], show: { ...DEFAULT_SHOW }, serverNow: 1000, next: null,
  needConsent: [], rehearsal: { on: false, record: false, since: 0 }, hands: [], spotlight: null, presenters: [], recordSkip: {}, mixMinus: false,
};

const steps: Array<[string, (s: StageState) => StageState]> = [
  ['Sam raises a hand', (s) => ({ ...s, hands: [{ userId: sam, at: 1 }] })],
  ['Ana raises a hand', (s) => ({ ...s, hands: [...s.hands, { userId: ana, at: 2 }] })],
  ['the host asks Ana to unmute', (s) => ({ ...s, mayUnmute: [ana] })],
  ['Mute all clears the asks', (s) => ({ ...s, mayUnmute: [] })],
  ['guests may no longer unmute', (s) => ({ ...s, guestCan: { ...s.guestCan, unmute: false } })],
  ['Sam is spotlit', (s) => ({ ...s, spotlight: sam })],
  ['the host talks privately with Ana', (s) => ({ ...s, talks: [{ by: host, with: ana }] })],
  ['the host lowers Sam\'s hand', (s) => ({ ...s, hands: s.hands.filter((h) => h.userId !== sam) })],
  ['the spotlight goes off (null, not gone)', (s) => ({ ...s, spotlight: null })],
  ['the talk ends', (s) => ({ ...s, talks: [] })],
  ['the scene goes away', (s) => ({ ...s, scene: null })],
  ['a field goes away', (s) => { const n: StageState = { ...s }; delete n.liveAudio; delete (n as Partial<StageState>).mix; return n; }],
  ['a field appears', (s) => ({ ...s, ended: true })],
];

const views: Array<[string, (s: StageState) => StageLike]> = [
  ['crew', (s) => s as unknown as StageLike],
  ...[sam, ana, 'g-other'].map((g): [string, (s: StageState) => StageLike] => [`guest ${g}`, (s) => guestStageView(s, g) as unknown as StageLike]),
];

let state: StageState = { ...start, liveAudio: { guestsFx: false, fx: {} } as unknown as StageState['liveAudio'] };
const held = new Map(views.map(([name, view]) => [name, JSON.parse(JSON.stringify(view(state))) as StageLike]));
let clock = 1000;
for (const [label, change] of steps) {
  const next = { ...change(state), serverNow: (clock += 500) };
  for (const [name, view] of views) {
    const patch = diffStage(view(state), view(next));
    const before = held.get(name) as StageLike;
    const after = patch ? applyStagePatch(before, JSON.parse(JSON.stringify(patch))) : { ...before, serverNow: next.serverNow };
    held.set(name, after);
    t(`${label}: ${name} holds what a whole copy would be`, canon(after) === canon(view(next)), { after, want: view(next) });
  }
  state = next;
}

// Size: a hand raise sends the hand list and the clock, not the state.
const raised = { ...state, hands: [{ userId: sam, at: 9 }], serverNow: 99 };
const crewPatch = diffStage(state as unknown as StageLike, raised as unknown as StageLike);
t('a hand raise patches only the hands (and the clock)', canon(Object.keys(crewPatch?.set ?? {}).sort()) === canon(['hands', 'serverNow']) && crewPatch?.gone.length === 0, crewPatch);
t('a patch is far smaller than the state', JSON.stringify(crewPatch).length * 3 < JSON.stringify(raised).length);
const samPatch = diffStage(guestStageView(state, sam) as unknown as StageLike, guestStageView(raised, sam) as unknown as StageLike);
t('a guest\'s patch is as small', canon(Object.keys(samPatch?.set ?? {}).sort()) === canon(['hands', 'serverNow']));
t('only the clock moved: nothing to send', diffStage(state as unknown as StageLike, { ...state, serverNow: 5 } as unknown as StageLike) === null);
const askOthers = { ...state, mayUnmute: [ana] };
t('an ask to someone else changes nothing in Sam\'s copy', diffStage(guestStageView(state, sam) as unknown as StageLike, guestStageView(askOthers, sam) as unknown as StageLike) === null);

t('copy numbers count up per process', nextRev(null, 'p1') === 'p1:1' && nextRev('p1:1', 'p1') === 'p1:2' && nextRev('p9:41', 'p2') === 'p2:42');

process.stdout.write(failed ? `${failed} FAILED\n` : 'ALL PASS\n');
process.exit(failed ? 1 : 0);
