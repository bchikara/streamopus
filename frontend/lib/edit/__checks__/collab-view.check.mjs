// Run: node --experimental-strip-types lib/edit/__checks__/collab-view.check.mjs
// Co-editing phase 2 view rules (lib/edit/collabView.ts): review page viewers, where someone just cut
// (placed on the timeline, gone after a while), which word each person is at, following.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const V = await import('../collabView.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const J = (x) => JSON.stringify(x);

const rita = { key: 'k1', name: 'Rita Reviewer', signedIn: false };
let list = V.withViewer([], rita, false);
list = V.withViewer(list, rita, false);
t('a viewer is listed once', list.length === 1);
t('one viewer line', V.viewersLine(list) === 'Rita is on the review page');
t('more viewers line', V.viewersLine([...list, { key: 'k2', name: '', signedIn: false }]) === '2 people are on the review page');
t('a viewer who left goes', V.withViewer(list, rita, true).length === 0);

const doc = { v: 1, format: 'landscape', clips: [{ id: 'a', start: 0, end: 4 }, { id: 'b', start: 6, end: 20 }], people: {}, layouts: [], overlays: [], sounds: [], captions: { on: true, style: 'clean' }, audio: { loudness: '-16' } };
const notice = { rev: 4, by: { id: 'u1', name: 'Maya Editor' }, cut: [{ from: 4, to: 6 }], restored: [{ from: 10, to: 12 }] };
const marks = V.withMarks([], notice, 1000);
t('a save notice makes a mark per stretch, in the saver\'s colour', marks.length === 2 && marks[0].kind === 'cut' && marks[1].kind === 'restore' && marks[0].color === marks[1].color && marks[0].until === 1000 + V.MARK_MS);
t('the same notice twice does not double the marks', V.withMarks(marks, notice, 1500).length === 2);
t('old marks go when new ones come', V.withMarks(marks, { ...notice, rev: 5 }, 1000 + V.MARK_MS + 1).length === 2);
t('a cut is marked at the join where it was', J(V.placeMark(doc, marks[0])) === J({ from: 4, to: 4 }), J(V.placeMark(doc, marks[0])));
t('a stretch brought back is marked where it plays', J(V.placeMark(doc, marks[1])) === J({ from: 8, to: 10 }), J(V.placeMark(doc, marks[1])));
const gone = { ...doc, clips: [{ id: 'b', start: 6, end: 20 }] };
t('a mark whose place was cut since is not drawn', V.placeMark(gone, { kind: 'restore', from: 1, to: 2 }) === null);

const peers = [
  { cid: 's1', userId: 'u1', name: 'Maya Editor', canEdit: true, at: 9 },
  { cid: 's2', userId: 'u2', name: 'Olive Owner', canEdit: true, at: 1, from: 2, to: 3 },
  { cid: 's3', userId: 'u3', name: 'Nobody Here', canEdit: true },
];
const hints = V.peerHints(peers, (e) => e + 1, (s) => Math.floor(s));
t('each person\'s word: from their selection, else their playhead', J(hints.map((h) => [h.cid, h.word])) === J([['s1', 10], ['s2', 3]]), J(hints));
t('someone with no place has no hint', !hints.some((h) => h.cid === 's3'));

t('following finds the person while here', V.followed(peers, 's2')?.name === 'Olive Owner' && V.followed(peers, 'gone') === null && V.followed(peers, null) === null);
t('a follower seeks only when off by more than the slack', V.needsSeek(10, 10.2) === false && V.needsSeek(10, 11) === true && V.needsSeek(10, undefined) === false);
const S = (type, key, inFollowUi) => V.stopsFollowing({ type, key, inFollowUi });
t('Escape stops following, even with focus on the avatar', S('keydown', 'Escape', true) && S('keydown', 'Escape', false));
t('any other key stops following, also on the avatar', S('keydown', 'ArrowLeft', true) && S('keydown', 'j', false));
t('Enter or Space on a follow control is left to its click (switch person, Stop)', !S('keydown', 'Enter', true) && !S('keydown', ' ', true) && S('keydown', 'Enter', false));
t('modifier keys alone do nothing', !S('keydown', 'Shift', false));
t('a click or scroll on the follow controls is theirs; elsewhere it stops', !S('pointerdown', undefined, true) && !S('wheel', undefined, true) && S('pointerdown', undefined, false) && S('wheel', undefined, false));
if (fail) { console.log(`${fail} failed`); process.exit(1); }
console.log('collab-view: all passed');
