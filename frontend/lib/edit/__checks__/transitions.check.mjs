// Run: node --experimental-strip-types lib/edit/__checks__/transitions.check.mjs
// Editing transitions (lib/edit/transitionOps.ts): which joins are cuts, adding
// with the default, changing one setting, apply to all (keeps hold), remove
// one and all (the key goes, so the document is stored as before), the default,
// entries for clips that are gone, and that splits and ripple deletes keep a
// transition on its cut. Placement maths are checked on the backend twin
// (backend/src/utils/__checks__/edit-transitions.check.ts).
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const D = await import('../doc.ts');
const T = await import('../transitionOps.ts');
const P = await import('../transitions.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const doc = (clips, more = {}) => ({ v: 1, format: 'landscape', clips: clips.map(([start, end], i) => ({ id: `k${i}`, start, end })), people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });

const d = doc([[0, 10], [20, 30], [30, 40], [50, 60]]);
const joins = T.joinsOf(d);
t('joins are real cuts only (k1 -> k2 plays straight through)', JSON.stringify(joins.map((j) => [j.clip, j.at])) === JSON.stringify([['k1', 10], ['k3', 30]]), JSON.stringify(joins));

const one = T.setTransition(d, 'k1', {});
t('adding uses the default (0.5 s cross dissolve)', JSON.stringify(one.transitions) === JSON.stringify([{ clip: 'k1', kind: 'dissolve', dur: 0.5 }]));
const longer = T.setTransition(one, 'k1', { dur: 7 });
t('changing one setting keeps the rest; length held to 2 s', JSON.stringify(longer.transitions) === JSON.stringify([{ clip: 'k1', kind: 'dissolve', dur: 2 }]));
t('the same value again changes nothing', T.setTransition(longer, 'k1', { dur: 2 }) === null);
const held = T.setTransition(longer, 'k1', { hold: true });
const unheld = T.setTransition(held, 'k1', { hold: false });
t('hold on and off', held.transitions[0].hold === true && !('hold' in unheld.transitions[0]));

const defaulted = T.setDefault(held, { kind: 'black', dur: 1 });
const all = T.applyToAll(defaulted, T.lookOf(defaulted));
t('apply to all puts the default on every cut and keeps a hold already chosen', JSON.stringify(all.transitions) === JSON.stringify([{ clip: 'k1', kind: 'black', dur: 1, hold: true }, { clip: 'k3', kind: 'black', dur: 1 }]), JSON.stringify(all.transitions));
t('apply to all with no cuts changes nothing', T.applyToAll(doc([[0, 10]]), P.TRANSITION_DEFAULT) === null);

const removed = T.setTransition(one, 'k1', null);
t('removing the last one drops the key (stored as before)', !('transitions' in removed));
t('remove all drops the key', !('transitions' in T.removeAll(all)));
t('removing where there is none changes nothing', T.setTransition(d, 'k1', null) === null && T.removeAll(d) === null);

// Clip edits: a split keeps the first half's id, so the transition stays on its cut; a deleted clip takes its transition with it.
const split = D.splitAt(all, 15);
t('a split inside the clip after a cut keeps the transition on the cut', JSON.stringify(T.placedOf(split, 60).map((p) => p.at)) === JSON.stringify([10, 30]), JSON.stringify(T.placedOf(split, 60).map((p) => p.at)));
const gone = D.removeClip(all, 'k3');
const cleaned = T.setTransition(gone, 'k1', { kind: 'wipe' });
t('editing after a clip went drops its stale transition', JSON.stringify(cleaned.transitions.map((x) => x.clip)) === JSON.stringify(['k1']));
const placed = T.placedOf(all, 60);
t('placed as the export places them: cut at 10 s and 30 s, 15 frames each side', JSON.stringify(placed.map((p) => [p.at, p.halfFrames])) === JSON.stringify([[10, 15], [30, 15]]));

console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail ? 1 : 0);
