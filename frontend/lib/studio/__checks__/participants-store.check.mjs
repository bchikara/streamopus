// Run: node --experimental-strip-types lib/studio/__checks__/participants-store.check.mjs
// Studio render budget (docs/STUDIO_PERFORMANCE.md, phase 2): the participants store
// (lib/studio/keyedStore.ts) tells only the changed person's readers, so one guest's mute
// re-renders their tile and audio control; and HostView and ResilientStudioContext stay
// small enough that nothing slips back into them (under 400 lines each).
import { readFileSync } from 'node:fs';
import { createKeyedStore } from '../keyedStore.ts';
import { mergeAll, mergeDescriptor, keyOf } from '../participantMerge.ts';

let fail = 0;
const t = (name, got, want) => { if (got !== want) { fail++; console.log('FAIL', name, 'got', got, 'want', want); } else console.log('ok  ', name); };

const person = (id, extra = {}) => ({ userId: id, userName: id, isMicOn: true, isCameraOn: true, ...extra });
const store = createKeyedStore(new Map([['a', person('a')], ['b', person('b')]]));
const calls = { a: 0, b: 0, c: 0, keys: 0, any: 0 };
const offA = store.subscribeKey('a', () => { calls.a++; });
store.subscribeKey('b', () => { calls.b++; });
store.subscribeKey('c', () => { calls.c++; });
store.subscribeKeys(() => { calls.keys++; });
store.subscribe(() => { calls.any++; });

// The way every writer changes one person: copy the map, replace that entry only.
const mute = (id) => store.update((prev) => { const next = new Map(prev); next.set(id, { ...prev.get(id), isMicOn: false }); return next; });

const keysBefore = store.keys();
mute('a');
t('a mute tells a', calls.a, 1);
t('a mute does not tell b', calls.b, 0);
t('a mute does not tell the key list', calls.keys, 0);
t('a mute tells whole-map readers once', calls.any, 1);
t('key list keeps its array', store.keys(), keysBefore);
t('a reads muted', store.get('a').isMicOn, false);
const bBefore = store.get('b');
t('b keeps its object', store.get('b'), bBefore);

store.update((prev) => prev);
t('an updater returning the same map tells nobody', calls.any, 1);
store.update((prev) => new Map(prev));
t('a copy with the same entries tells nobody', calls.any, 1);

store.update((prev) => new Map(prev).set('c', person('c')));
t('join tells the joiner', calls.c, 1);
t('join tells the key list', calls.keys, 1);
t('join does not tell a', calls.a, 1);
t('join does not tell b', calls.b, 0);
t('key list is a new array after a join', store.keys() === keysBefore, false);
t('key list in join order', store.keys().join(','), 'a,b,c');

store.update((prev) => { const next = new Map(prev); next.delete('b'); return next; });
t('leave tells the leaver', calls.b, 1);
t('leave tells the key list', calls.keys, 2);
t('leave does not tell a or c', calls.a + calls.c, 2);
t('left person reads undefined', store.get('b'), undefined);

offA();
mute('a');
t('unsubscribed reader is not told', calls.a, 1);

// The caller's map is copied: mutating it afterwards changes nothing readers see.
const mine = new Map([['x', person('x')]]);
store.set(mine);
mine.set('y', person('y'));
t('store keeps its own copy', store.get('y'), undefined);

// Size budget: the split stays split.
const lines = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8').split('\n').length;
const BUDGET = 400;
for (const rel of ['../../../components/studio/views/HostView.tsx', '../../../contexts/ResilientStudioContext.tsx']) {
  const n = lines(rel);
  t(`${rel.split('/').pop()} under ${BUDGET} lines (${n})`, n < BUDGET, true);
}

// Large meetings: one entry written in place (setKey) gives exactly what copying the room gave (update),
// readers and listeners alike, over a long run of joins, mutes, leaves and rejoins.
{
  const watch = (st, ids) => {
    const n = { keys: 0, any: 0 };
    ids.forEach((id) => { n[id] = 0; st.subscribeKey(id, () => { n[id]++; }); });
    st.subscribeKeys(() => { n.keys++; });
    st.subscribe(() => { n.any++; });
    return n;
  };
  const ids = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5'];
  const fast = createKeyedStore();
  const old = createKeyedStore();
  const nf = watch(fast, ids);
  const no = watch(old, ids);
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const objs = new Map();
  let same = true;
  for (let step = 0; step < 400; step++) {
    const id = ids[rnd(ids.length)];
    const op = rnd(4);
    let value;
    if (op === 0) value = undefined;
    else if (op === 1 && old.get(id)) value = old.get(id);
    else { value = person(id, { isMicOn: rnd(2) === 0, step }); }
    objs.set(step, value);
    fast.setKey(id, value);
    old.update((prev) => {
      if (value === undefined) { if (!prev.has(id)) return prev; const next = new Map(prev); next.delete(id); return next; }
      const next = new Map(prev); next.set(id, value); return next;
    });
    const a = [...fast.all()], b = [...old.all()];
    if (a.length !== b.length || a.some(([k, v], i) => b[i][0] !== k || b[i][1] !== v) || fast.keys().join() !== old.keys().join()) { same = false; break; }
  }
  t('setKey holds what copying the room held, every step', same, true);
  t('the same per-person listeners heard', ids.every((id) => nf[id] === no[id]), true);
  t('the same key-list listeners heard', nf.keys, no.keys);
  t('the same whole-room listeners heard', nf.any, no.any);
  const snap = fast.all();
  t('the whole room is the same object until a change', fast.all(), snap);
  fast.setKey('p0', person('p0', { fresh: true }));
  t('a change gives a new whole-room object', fast.all() !== snap, true);
}

// The joiner's list in one change gives what merging people one by one gave.
{
  const list = [
    { userId: 'u1', socketId: 's1', userName: 'Ana', role: 'guest', isMicOn: false },
    { userId: 'u2', socketId: 's2', userName: '', isCameraOn: false },
    { socketId: 's3', userName: 'No account' },
    { userId: 'u1', socketId: 's1b', isScreenSharing: true },
    { userName: 'nobody' },
  ];
  const known = new Map([['u2', { ...mergeDescriptor(undefined, { userId: 'u2', userName: 'Ben' }, 'u2'), stream: 'cam', hasRaisedHand: true }]]);
  const one = new Map(known);
  for (const d of list) { const k = keyOf(d); if (k) one.set(k, mergeDescriptor(one.get(k), d, k)); }
  const batch = mergeAll(known, list);
  t('batch and one by one hold the same people', [...batch.keys()].join(), [...one.keys()].join());
  t('batch and one by one hold the same entries', JSON.stringify([...batch]), JSON.stringify([...one]));
  t('what was known is kept (name, stream, hand)', batch.get('u2').userName + batch.get('u2').stream + batch.get('u2').hasRaisedHand, 'Bencamtrue');
  t('an empty list changes nothing', mergeAll(known, []), known);
}

if (fail) { console.log(`\n${fail} failed`); process.exit(1); }
console.log('\nall passed');
