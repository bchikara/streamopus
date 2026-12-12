// Standalone check for what each role receives of the stage state (services/stageView.ts).
//
//   run (from backend/):  npx tsx src/services/__checks__/stage-view.check.ts
//
// A guest gets who is on stage, the rules, the on-air scene and show, their own talk and the
// talkback that reaches them; never the scene list, unsent edits, the Show panel's prepared text,
// other people's talk partners, or other guests' unmute permissions. The room metadata mirror
// (readable by every participant) carries only what is on air. The crew's lined-up next scene
// (Studio Mode) reaches no guest. Needs nothing running.

import { guestStageView, guestTalkback, onAirShow, roomMirror, talksFor } from '../stageView';
import type { StageState } from '../stageState';
import { DEFAULT_SHOW } from '../../utils/showState';
import type { Scene } from '../../utils/sceneSchema';
import type { BrandKit } from '../../utils/brandSchema';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const host = 'h1', sam = 'g-sam', ana = 'g-ana', pat = 'p-pat';
const scene = (id: string) => ({ id, name: `Scene ${id}`, layers: [] }) as unknown as Scene;
const brand = { name: 'Brand' } as unknown as BrandKit;
const full: StageState = {
  sessionId: 's1', hostId: host, stage: [host, sam], order: [sam, host], looks: { [sam]: { fit: 'fit', fx: 40, fy: 50 } },
  producers: [pat],
  talks: [{ by: host, with: ana }],
  talkback: [{ by: pat, to: 'host', on: true }, { by: 'p-2', to: ana, on: true }, { by: 'p-3', to: 'all', on: false }],
  scene: { setupId: 'setup-secret', setupName: 'Secret setup', sceneId: 'a', scenes: [scene('a'), scene('b'), scene('c')], active: scene('a'), brand, pending: true, chosen: true, banners: [{ title: 'Saved banner secret', subtitle: 'Crew only' }] },
  guestCan: { screen: true, chat: false, unmute: false },
  mayUnmute: [sam, ana],
  show: { ...DEFAULT_SHOW, ticker: { on: false, text: 'Draft ticker nobody should see', at: 0 }, goal: { on: false, label: 'Secret goal', current: 3, target: 9, at: 0 }, lowerThird: { id: 'lt', title: 'Prepared title', subtitle: 'x', seconds: 8, until: null, on: false, shownAt: 0, hiddenAt: null }, lastMoment: 'Draft moment', titles: { [sam]: 'Private title secret', [host]: 'Host title secret' } },
  serverNow: 1000,
  next: { setupId: 'setup-secret', sceneId: 'b', by: pat, byName: 'Yash Lineup', at: 900 },
  needConsent: [sam, ana],
  rehearsal: { on: true, record: false, since: 500 },
  hands: [{ userId: sam, at: 700 }],
  spotlight: sam,
  presenters: [sam],
  recordSkip: { [sam]: ['screen'], [ana]: ['camera', 'mic'] },
  mixMinus: true,
};

// Sam: on stage, not in any talk.
const g = guestStageView(full, sam);
const text = JSON.stringify(g);
// People's banner titles and the setup's saved banners are the crew's prepared text (Show panel).
check(!text.includes('title secret') && !text.includes('Saved banner secret'), 'a guest gets no banner titles and no saved banner list');
check(Object.keys(onAirShow(full.show).titles).length === 0, 'the on-air show (guests, room mirror, overlay link, a guest GET) carries no titles');
check(JSON.stringify(roomMirror(full, full.scene?.active ?? null, brand)).includes('title secret') === false, 'the room mirror carries no titles');
check(full.show.titles[sam] === 'Private title secret' && full.scene?.banners?.length === 1, 'the crew state keeps titles and banners');
check(JSON.stringify(g.stage) === JSON.stringify(full.stage), 'guest sees who is on stage');
check(JSON.stringify(g.order) === JSON.stringify(full.order), 'guest sees seat order');
check(g.hostId === host && g.producers.includes(pat), 'guest knows the host and producers (ids only)');
check(g.guestCan.chat === false && g.guestCan.unmute === false, 'guest gets the rules');
check(JSON.stringify(g.mayUnmute) === JSON.stringify([sam]), 'guest sees only their own ask-to-unmute', g.mayUnmute);
check(JSON.stringify(g.recordSkip) === JSON.stringify({ [sam]: ['screen'] }) && g.mixMinus === true, 'guest sees only what is left out of their own recording, and the mix-minus', g.recordSkip);
check(JSON.stringify(guestStageView(full, 'g-zed').recordSkip) === '{}', 'a guest with nothing left out gets an empty selection');
check(g.mix !== undefined && guestStageView({ ...full, mixMinus: false }, sam).mix === undefined, 'a guest gets the on-stage levels only with mix-minus on');
check(g.scene !== null && g.scene.scenes.length === 0, 'no scene list for guests', g.scene?.scenes.length);
check(g.scene?.active.id === 'a' && g.scene?.sceneId === 'a', 'guest gets the on-air scene');
check(!g.scene?.pending && !g.scene?.chosen && g.scene?.setupName === '' && g.scene?.setupId === '', 'no setup name, id or unsent-edit flag');
check(!text.includes('Secret setup') && !text.includes('setup-secret') && !text.includes('Scene b'), 'nothing of the setup leaks', text.length);
check(!text.includes('Draft ticker') && !text.includes('Secret goal') && !text.includes('Prepared title') && !text.includes('Draft moment'), 'no Show panel internals');
check(g.talks.length === 1 && g.talks[0].by === host && g.talks[0].with === '', 'another talk shows only who is off air', g.talks);
check(!text.includes(ana), 'the other guest in a talk is never named to Sam');
check(g.talkback.length === 1 && g.talkback[0].to === 'all', 'talkback: only what reaches Sam (to all)', g.talkback);

check(JSON.stringify(g.needConsent) === JSON.stringify([sam]), 'guest sees only whether they still have to agree to be recorded', g.needConsent);
check(g.next === null && !text.includes('Yash Lineup'), 'guest never gets the crew\'s lined-up next scene', g.next);

// Ana: in the host's talk, and a producer's talkback target.
const a = guestStageView(full, ana);
check(a.talks.length === 1 && a.talks[0].by === host && a.talks[0].with === ana, 'a guest in a talk sees it in full');
check(a.talkback.some((t) => t.by === 'p-2') && !a.talkback.some((t) => t.to === 'host'), 'talkback aimed at Ana reaches her; host-only does not', a.talkback);

// Pure helpers.
check(talksFor([{ by: 'x', with: 'y' }], 'z')[0].with === '', 'talksFor hides partners');
check(guestTalkback([{ by: 'g', to: 'all', on: true }], 'g').length === 0, 'a guest never gets their own entry');
const shown = onAirShow({ ...DEFAULT_SHOW, ticker: { on: true, text: 'Live now', at: 0 }, goal: { on: true, label: 'Subs', current: 1, target: 2, at: 0 } });
check(shown.ticker.text === 'Live now' && shown.goal.label === 'Subs', 'on-air graphics keep their text');
// Taken off air at 10 000: kept while its out animation can still play (5 s), then blanked.
const leaving = { ...DEFAULT_SHOW, ticker: { on: false, text: 'Bye', at: 10_000 }, lowerThird: { id: 'lt', title: 'Ada', subtitle: '', seconds: 0, until: null, on: false, shownAt: 9000, hiddenAt: 10_000 } };
check(onAirShow(leaving, 12_000).ticker.text === 'Bye' && onAirShow(leaving, 12_000).lowerThird?.title === 'Ada', 'a graphic just taken off keeps its text for the out animation');
check(onAirShow(leaving, 15_001).ticker.text === '' && onAirShow(leaving, 15_001).lowerThird === null, 'and loses it once the out animation is over');

// Room metadata (renderer; every participant can read it).
const meta = roomMirror(full, full.scene?.active ?? null, brand);
const metaText = JSON.stringify(meta);
check(!metaText.includes('Yash Lineup') && !('next' in meta), 'metadata never carries the lined-up next scene');
check(meta.talks.length === 1 && meta.talks[0].by === host && meta.talks[0].with === '', 'metadata talks: who is off air, not with whom');
check(!metaText.includes(ana) || full.stage.includes(ana), 'metadata never names the backstage talk partner');
check(!metaText.includes('Draft ticker') && !metaText.includes('Prepared title'), 'metadata show is on-air only');
check(JSON.stringify(meta.stage) === JSON.stringify(full.stage) && meta.host === host, 'metadata keeps the stage for the renderer');
check(meta.spotlight === sam, 'metadata carries the spotlight for the renderer');
check(g.rehearsal.on && g.hands.length === 1 && g.spotlight === sam && g.presenters.includes(sam), 'guest sees rehearsal, hand queue, spotlight and presenters (late joiners included)');

// The crew copy is the full state (emitStage sends `state` itself to studio:<id>:control).
check(full.scene?.scenes.length === 3 && full.talks[0].with === ana && full.next?.sceneId === 'b', 'the crew state is untouched by projecting');

process.stdout.write(`stage-view: ${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
