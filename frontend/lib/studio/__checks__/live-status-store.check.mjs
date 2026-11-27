// Run: node --experimental-strip-types lib/studio/__checks__/live-status-store.check.mjs
// The shared live-status reader (lib/studio/liveStatusStore.ts): one poll and one socket listener per
// session however many callers subscribe (a guest's top bar and viewer feed used to poll twice),
// polls stop with the last subscriber, the push updates everyone, a drop raises once with one chime.
import { LiveStatusStore, POLL_MS, FAST_MS } from '../liveStatusStore.ts';
import { parseLiveBody } from '../liveState.ts';

let fail = 0;
const t = (name, got, want) => { if (got !== want) { fail++; console.log('FAIL', name, 'got', got, 'want', want); } else console.log('ok  ', name); };

let clock = 1_000_000;
const intervals = new Map();
let nextId = 1;
let fetches = 0;
let chimes = 0;
let answer = { streams: [] };
const deps = {
  fetchLive: async () => { fetches++; return answer; },
  parse: parseLiveBody,
  chime: () => { chimes++; },
  now: () => clock,
  setInterval: (fn, ms) => { const id = nextId++; intervals.set(id, { fn, ms }); return id; },
  clearInterval: (id) => { intervals.delete(id); },
  setTimeout: () => nextId++,
  clearTimeout: () => undefined,
};
const flush = () => new Promise((r) => setTimeout(r, 0));
const tick = async () => { for (const { fn } of [...intervals.values()]) fn(); await flush(); };

const store = new LiveStatusStore(deps);
const SID = 's1';
let aCalls = 0;
let bCalls = 0;
const unA = store.subscribe(SID, () => { aCalls++; });
const unB = store.subscribe(SID, () => { bCalls++; });
await flush();
t('two subscribers, one first read', fetches, 1);
t('two subscribers, one poll running', store.running(), 1);
t('one interval timer', intervals.size, 1);
t('the slow poll is 8 s', [...intervals.values()][0].ms, POLL_MS);
await tick();
t('each tick reads once for both', fetches, 2);

const stream = { egressId: 'e1', active: true, destinations: 2, failing: 0, platforms: ['YouTube'], startedAt: 5 };
answer = { streams: [stream] };
await tick();
t('both callers see live', store.get(SID).live, true);
t('both listeners told', aCalls === 1 && bCalls === 1, true);
const same = store.get(SID);
await tick();
t('nothing new keeps the same object', store.get(SID), same);

// Socket push: one listener for two binds.
const handlers = [];
const socket = { on: (ev, fn) => { handlers.push({ ev, fn }); }, off: (ev, fn) => { const i = handlers.findIndex((h) => h.fn === fn); if (i >= 0) handlers.splice(i, 1); } };
const unbind1 = store.bindSocket(SID, socket);
const unbind2 = store.bindSocket(SID, socket);
t('one socket listener for two binds', handlers.length, 1);
answer = { streams: [] };
handlers[0].fn({ sessionId: 'other', streams: [] });
t('a push for another session is ignored', store.get(SID).live, true);
handlers[0].fn({ sessionId: SID, streams: [] });
t('a push ends it', store.get(SID).live, false);
t('an unplanned end is a drop', store.get(SID).dropped, true);
t('one chime for the drop', chimes, 1);
await tick();
t('the next poll does not chime again', chimes, 1);
store.dismiss(SID);
t('dismiss clears the drop for everyone', store.get(SID).dropped, false);

// A deliberate stop is no drop, and polls go fast for a while.
answer = { streams: [stream] };
await tick();
store.noteChange('stop');
t('a change polls fast', [...intervals.values()][0].ms, FAST_MS);
answer = { streams: [] };
await tick();
t('a stop by the host is no drop', store.get(SID).dropped, false);
t('still one poll after a change', intervals.size, 1);

unbind1();
t('socket listener stays while bound once more', handlers.length, 1);
unbind2();
t('socket listener goes with the last bind', handlers.length, 0);
unA();
t('poll keeps running for the other caller', store.running(), 1);
unB();
t('poll stops with the last caller', store.running(), 0);
t('no timers left', intervals.size, 0);

// Guests: only { live }, never a drop.
const g = new LiveStatusStore(deps);
const unG = g.subscribe('s2', () => undefined);
answer = { live: true };
await tick();
answer = { live: false };
await tick();
t('a guest never sees a drop', g.get('s2').dropped, false);
unG();

if (fail) { console.log(`${fail} failed`); process.exit(1); }
console.log('live-status-store: all passed');
