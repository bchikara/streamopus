// Standalone check for presenting slides and drawing on them (tracker web-slides P2, web-annotation P3).
//
//   run (from backend/):  npx tsx src/utils/__checks__/presenter-annotate.check.ts
//
// Asserts: the host and producers may always advance slides and draw; a guest only when named a presenter;
// someone not in the session never; only crew grant, and only to guests. A presenter tab of a guest gets the
// guest projection (no other scenes, no Studio Mode), the crew the full state. Drawing ops are cleaned: points
// clamped to the canvas, rounded, capped in count; unknown tools, colours, ids and ops are dropped; laser points
// keep their time and never stay in the state. Strokes grow by id and the oldest go past the cap. A slide change
// clears strokes (keeping the spotlight) unless keep is on. The presentation stopping resets strokes, spotlight and
// keep; the session ending forgets the store's copy (services/annotationStore.ts). Page text splits into per-slide
// default notes.
// Needs nothing running.

import { applyOps, afterSlideChange, resetOps, sanitizeOps, slideChangeOps, EMPTY_ANNOT, MAX_OPS_PER_BATCH, MAX_POINTS_PER_OP, MAX_STROKES, SPOT_MAX_R } from '../annotation';
import { cleanNote, deckSrcs, findDeck, hasDeck, mayGrant, maySlide, splitPageText, MAX_NOTE_CHARS } from '../presenter';
import { presenterView } from '../../services/presenterFeed';
import { annotOf, endAnnotations, presentationStopped, recordOps, slideChanged } from '../../services/annotationStore';
import type { Layer, Scene } from '../sceneSchema';
import { DEFAULT_SHOW } from '../showState';
import type { StageState } from '../../services/stageState';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

// Permissions
t('host may present', maySlide('host', 'h', []));
t('producer may present', maySlide('producer', 'p', []));
t('guest may not by default', !maySlide('guest', 'g', []));
t('named guest may', maySlide('guest', 'g', ['g']));
t('another guest named does not count', !maySlide('guest', 'g', ['x']));
t('not in session never', !maySlide(null, 'g', ['g']) && !maySlide(undefined, undefined, []));
t('guest without id never', !maySlide('guest', undefined, ['']));
t('host and producer grant to a guest', mayGrant('host', 'guest') && mayGrant('producer', 'guest'));
t('a guest cannot grant', !mayGrant('guest', 'guest'));
t('no grant to host or producer or stranger', !mayGrant('host', 'host') && !mayGrant('host', 'producer') && !mayGrant('host', null));

// Presenter tab projection
const state = {
  sessionId: 's1', hostId: 'h', stage: ['h'], order: ['h'], looks: {}, producers: [], talks: [], talkback: [],
  scene: { setupId: 'set', setupName: 'Secret setup', sceneId: 'a', scenes: [{ id: 'b' }], active: { id: 'a' }, brand: {}, pending: true },
  guestCan: { screen: true, chat: true, unmute: true }, mayUnmute: [], show: DEFAULT_SHOW, serverNow: 1, next: { sceneId: 'b' }, needConsent: [], presenters: ['g'],
} as unknown as StageState;
const guestView = presenterView(state, { userId: 'g', presenterOf: { s1: 'guest' } });
t('guest presenter tab: on-air scene only', guestView.scene?.scenes.length === 0 && guestView.scene?.setupName === '' && guestView.next === null);
t('guest presenter tab: sees presenters list', (guestView.presenters ?? []).includes('g'));
t('crew presenter tab: full state', presenterView(state, { userId: 'h', presenterOf: { s1: 'host' } }) === state);
t('unmarked tab: projection, never full', presenterView(state, {}) !== state);

// Ops cleaning
const ops = sanitizeOps([
  { t: 'stroke', id: 'a1', tool: 'pen', color: 'lime', pts: [-0.5, 0.123456, 2, 0.5, 0.3] },
  { t: 'stroke', id: 'bad id!', tool: 'pen', color: 'lime', pts: [0.1, 0.1] },
  { t: 'stroke', id: 'a2', tool: 'marker', color: 'lime', pts: [0.1, 0.1] },
  { t: 'stroke', id: 'a3', tool: 'pen', color: 'blue', pts: [0.1, 0.1] },
  { t: 'laser', pts: [0.5, 0.5, 10, 0.6, 0.6, 99999] },
  { t: 'spot', x: 0.5, y: 2, r: 9 },
  { t: 'rm -rf' }, null, 'x', { t: 'keep', on: 'yes' },
]);
const s0 = ops[0] as { pts: number[] };
t('stroke points clamped and rounded, odd tail dropped', JSON.stringify(s0.pts) === JSON.stringify([0, 0.1235, 1, 0.5]), JSON.stringify(s0.pts));
t('bad id, tool, colour dropped', ops.filter((o) => o.t === 'stroke').length === 1);
const laser = ops.find((o) => o.t === 'laser') as { pts: number[] };
t('laser keeps its ms, capped', laser.pts[2] === 10 && laser.pts[5] === 1000);
const spot = ops.find((o) => o.t === 'spot') as { y: number; r: number };
t('spotlight clamped', spot.y === 1 && spot.r === SPOT_MAX_R);
t('unknown ops dropped', ops.length === 3);
t('batch count capped', sanitizeOps(Array.from({ length: 100 }, () => ({ t: 'clear' }))).length === MAX_OPS_PER_BATCH);
t('points per op capped', (sanitizeOps([{ t: 'stroke', id: 'x', tool: 'pen', color: 'red', pts: Array.from({ length: 2000 }, () => 0.5) }])[0] as { pts: number[] }).pts.length === MAX_POINTS_PER_OP * 2);
t('not an array: nothing', sanitizeOps({ t: 'clear' }).length === 0);

// Reducer
let st = applyOps(EMPTY_ANNOT, sanitizeOps([{ t: 'stroke', id: 's', tool: 'pen', color: 'red', pts: [0.1, 0.1] }, { t: 'stroke', id: 's', tool: 'pen', color: 'red', pts: [0.2, 0.2] }, { t: 'laser', pts: [0.3, 0.3, 0] }]));
t('stroke continues by id', st.strokes.length === 1 && st.strokes[0].pts.length === 4);
t('laser never stored', JSON.stringify(st).indexOf('0.3') < 0);
st = applyOps(st, sanitizeOps([{ t: 'spot', x: 0.5, y: 0.5, r: 0.2 }]));
t('spotlight set', st.spot?.r === 0.2);
let many = EMPTY_ANNOT;
for (let i = 0; i < MAX_STROKES + 5; i++) many = applyOps(many, [{ t: 'stroke', id: `k${i}`, tool: 'pen', color: 'white', pts: [0.1, 0.1] }]);
t('oldest strokes go past the cap', many.strokes.length === MAX_STROKES && many.strokes[0].id === 'k5');
t('clear removes strokes and spotlight', (() => { const c = applyOps(st, [{ t: 'clear' }]); return c.strokes.length === 0 && c.spot === null; })());

// Slide change
const changed = afterSlideChange(st);
t('slide change clears strokes', changed.state.strokes.length === 0 && changed.op?.t === 'clear');
t('slide change keeps the spotlight', changed.state.spot?.r === 0.2);
const wire = slideChangeOps(st);
t('wire ops re-send the spotlight after clear', wire.length === 2 && wire[1].t === 'spot' && applyOps(st, wire).spot?.r === 0.2 && applyOps(st, wire).strokes.length === 0);
const kept = applyOps(st, [{ t: 'keep', on: true }]);
t('keep on: slide change leaves strokes', afterSlideChange(kept).op === null && slideChangeOps(kept).length === 0 && afterSlideChange(kept).state.strokes.length === 1);
t('nothing drawn: no op', afterSlideChange(EMPTY_ANNOT).op === null);

// Presentation stopped / session ended
const reset = resetOps(kept);
t('stop resets strokes, spotlight and keep', JSON.stringify(applyOps(kept, reset)) === JSON.stringify(EMPTY_ANNOT), JSON.stringify(reset));
t('stop with nothing drawn: no op', resetOps(EMPTY_ANNOT).length === 0);
t('stop with only keep on: keep off', JSON.stringify(resetOps({ ...EMPTY_ANNOT, keep: true })) === JSON.stringify([{ t: 'keep', on: false }]));

// The store's copy (what a newly opened studio or presenter tab loads)
const SID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
recordOps(SID, [{ t: 'keep', on: true }, { t: 'stroke', id: 's1', tool: 'pen', color: 'lime', pts: [0.1, 0.1] }]);
t('store keeps marks while kept', slideChanged(SID).length === 0 && annotOf(SID).strokes.length === 1 && annotOf(SID).keep);
endAnnotations(SID);
t('session end forgets marks and keep', annotOf(SID).strokes.length === 0 && !annotOf(SID).keep && annotOf(SID).spot === null);
recordOps(SID, [{ t: 'keep', on: true }, { t: 'stroke', id: 's2', tool: 'pen', color: 'lime', pts: [0.2, 0.2] }]);
const stopOps = presentationStopped(SID);
t('presentation stop forgets marks and keep', stopOps.length === 2 && annotOf(SID).strokes.length === 0 && !annotOf(SID).keep);
recordOps(SID, [{ t: 'stroke', id: 's3', tool: 'pen', color: 'lime', pts: [0.3, 0.3] }]);
t('scene change without keep clears strokes', slideChanged(SID).length === 1 && annotOf(SID).strokes.length === 0);
endAnnotations(SID);

// Decks and notes
const deck = { id: 'd1', type: 'slideshow', props: { advance: 'click', srcs: '/a.jpg|/b.jpg|' } } as unknown as Layer;
const timed = { id: 'd2', type: 'slideshow', props: { advance: 'auto', srcs: '/c.jpg' } } as unknown as Layer;
const scene = { id: 'sc', layers: [timed], nested: [{ id: 'n', layers: [deck] }] } as unknown as Scene;
t('deck found in a nested scene', findDeck(scene, 'd1')?.id === 'd1');
t('scene with a nested deck has a deck', hasDeck(scene) && !hasDeck({ id: 'x', layers: [timed] } as unknown as Scene) && !hasDeck(null));
t('timed slideshow is not a deck', findDeck(scene, 'd2') === null && findDeck(null, 'd1') === null);
t('deck pictures in order', JSON.stringify(deckSrcs(deck)) === JSON.stringify(['/a.jpg', '/b.jpg']));
const pages = splitPageText('Title one   \n\n\n\nBody\fSecond\f', 3);
t('page text per slide', pages[0] === 'Title one\n\nBody' && pages[1] === 'Second' && pages[2] === '', JSON.stringify(pages));
t('note cleaned and bounded', cleanNote('a\r\nb\u0007') === 'a\nb' && (cleanNote('x'.repeat(9000)) ?? '').length === MAX_NOTE_CHARS && cleanNote(5) === null);

process.stdout.write(failed ? `\n${failed} check(s) failed\n` : '\nall presenter-annotate checks passed\n');
process.exit(failed ? 1 : 0);
