// Run: node --experimental-strip-types lib/meeting/large/__checks__/large-meeting.check.mjs
// The large meeting's receive rules (lib/meeting/large/): the voice slots (latest N speakers, the
// quietest holder makes room, nobody speaking is cut off, back-and-forth never re-subscribes, people
// who left drop out), the gallery (page size per screen, stable order, pages kept in range, grid
// shapes, the speaker strip) and the plan (only visible cameras, layer by tile count, the presented
// screen high, everything else not received).
import { NO_SLOTS, currentSpeaker, nextSlots, sameHolders } from '../speakers.ts';
import { gridShape, pageOf, pageSizeFor, stripOf, tileOrder } from '../gallery.ts';
import { decide, layerForTiles, planKey, planOf } from '../plan.ts';
import { QUIET_ENTRY_AT, startsQuiet } from '../joinDefaults.ts';
import { CHOICE_MS, savesChoice } from '../deviceChoice.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '-', JSON.stringify(got)); } };

const everyone = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
let s = NO_SLOTS;
s = nextSlots(s, ['a'], everyone, 3, 1);
s = nextSlots(s, ['b', 'c'], everyone, 3, 2);
ok('slots fill as people speak', s.holders.join() === 'a,b,c', s);
s = nextSlots(s, ['d'], everyone, 3, 3);
ok('a new voice takes the quietest holder', s.holders.join() === 'b,c,d', s);
const before = s;
s = nextSlots(s, ['b'], everyone, 3, 4);
s = nextSlots(s, ['c'], everyone, 3, 5);
s = nextSlots(s, ['b', 'd'], everyone, 3, 6);
ok('a back-and-forth among holders never re-subscribes', sameHolders(before, s), s);
s = nextSlots(s, ['b', 'c', 'd'], everyone, 3, 7);
s = nextSlots(s, ['b', 'c', 'd', 'e'], everyone, 3, 8);
ok('nobody speaking is cut off; the new voice waits', s.holders.join() === 'b,c,d', s);
s = nextSlots(s, ['e'], everyone, 3, 9);
ok('the waiting voice gets in once someone is quiet', s.holders.includes('e') && s.holders.length === 3, s);
s = nextSlots(s, [], new Set(['e', 'f']), 3, 10);
ok('people who left drop out', s.holders.join() === 'e', s);
s = nextSlots(nextSlots(s, ['f', 'g'], everyone, 5, 11), [], everyone, 2, 12);
ok('a smaller N keeps the most recent', s.holders.length === 2, s);
ok('speaker: loudest holder now', currentSpeaker({ holders: ['x', 'y'], lastSpoke: { x: 1, y: 2 } }, ['x']) === 'x');
ok('speaker: else the last one heard', currentSpeaker({ holders: ['x', 'y'], lastSpoke: { x: 1, y: 2 } }, []) === 'y');
ok('speaker: nobody yet', currentSpeaker(NO_SLOTS, []) === null);

ok('25 a page on a desktop', pageSizeFor(1600, 900, 25) === 25);
ok('16 on a laptop', pageSizeFor(1280, 800, 25) === 16);
ok('9 on a tablet', pageSizeFor(800, 1000, 25) === 9);
ok('4 on a landscape phone, 6 on a tall one', pageSizeFor(600, 400, 25) === 4 && pageSizeFor(390, 844, 25) === 6);
ok('never more than the server allows', pageSizeFor(2000, 1200, 9) === 9);

const order = tileOrder({ ids: ['z', 'me', 'y', 'x', 'h'], me: 'me', featured: 'x', hands: ['h'], joinedAt: { z: 3, y: 1, x: 2, h: 9 } });
ok('order: me, featured, hands, then join order', order.join() === 'me,x,h,y,z', order);
const people = Array.from({ length: 60 }, (_, i) => `p${String(i).padStart(2, '0')}`);
const p2 = pageOf(people, 1, 25);
ok('page two shows 26-50', p2.ids[0] === 'p25' && p2.ids.length === 25 && p2.pages === 3, p2);
ok('a page past the end is kept in range', pageOf(people.slice(0, 30), 5, 25).page === 1);
ok('an empty room has one page', pageOf([], 0, 25).pages === 1);
ok('grid 25 = 5x5, 9 = 3x3, 2 = 2x1', [gridShape(25), gridShape(9), gridShape(2)].map((g) => `${g.cols}x${g.rows}`).join() === '5x5,3x3,2x1');
ok('portrait phone grid is 2 wide', gridShape(6, true).cols === 2);
ok('strip: speakers first, never the featured', stripOf(['a', 'b', 'c', 'd'], ['c', 'a'], 'a', 3).join() === 'c,b,d');

ok('layer by tile count', [layerForTiles(2), layerForTiles(9), layerForTiles(25)].join() === 'high,medium,low');
const gallery = planOf({ view: 'gallery', visible: people.slice(0, 25), featured: null, screen: null, audible: ['p40', 'p02'] });
ok('gallery: only the page is received', Object.keys(gallery.camera).length === 25 && decide(gallery, 'p30', 'video', 'camera') === false);
ok('gallery: 25 tiles at the low layer', decide(gallery, 'p03', 'video', 'camera') === 'low');
ok('audio: only the voice slots, on any page', decide(gallery, 'p40', 'audio', 'camera') === true && decide(gallery, 'p03', 'audio', 'camera') === false);
const speaker = planOf({ view: 'speaker', visible: ['b', 'c'], featured: 'a', screen: null, audible: ['a'] });
ok('speaker view: featured high, strip low', decide(speaker, 'a', 'video', 'camera') === 'high' && decide(speaker, 'b', 'video', 'camera') === 'low');
const sharing = planOf({ view: 'speaker', visible: ['b'], featured: 'a', screen: 's', audible: ['a'] });
ok('a presented screen is high and heard', decide(sharing, 's', 'video', 'screen') === 'high' && decide(sharing, 's', 'audio', 'screen') === true);
ok('another screen is not received', decide(sharing, 'b', 'video', 'screen') === false);
ok('while a screen is presented the featured camera is not big', decide(sharing, 'a', 'video', 'camera') === false);
ok('scene sources and others are not received', decide(gallery, 'p01', 'video', 'other') === false);
ok('plan key ignores order', planKey(planOf({ view: 'gallery', visible: ['a', 'b'], featured: null, screen: null, audible: ['x', 'y'] })) === planKey(planOf({ view: 'gallery', visible: ['b', 'a'], featured: null, screen: null, audible: ['y', 'x'] })));

// The green room's starting switches (owner decision 2026-12-18): off only in a big meeting, never forced.
ok('a big meeting starts a guest quiet', startsQuiet({ meeting: true, role: 'guest', present: QUIET_ENTRY_AT }));
ok('a co-host too', startsQuiet({ meeting: true, role: 'producer', present: 300 }));
ok('a small meeting starts on', !startsQuiet({ meeting: true, role: 'guest', present: QUIET_ENTRY_AT - 1 }));
ok('the host always starts on', !startsQuiet({ meeting: true, role: 'host', present: 500 }));
ok('a show never starts quiet', !startsQuiet({ meeting: false, role: 'guest', present: 500 }));
ok('unknown size: no change', !startsQuiet({ meeting: true, role: 'guest', present: null }));
ok('unknown role (still loading): no change', !startsQuiet({ meeting: true, role: null, present: 500 }));

// What a refresh rejoins with: only a change that follows a press (dock or shortcut) or a host's mute.
ok('a change right after a press is saved', savesChoice({ choseAt: 1000, now: 1500, leaving: false }));
ok('a change with no press behind it is not', !savesChoice({ choseAt: 0, now: 1500, leaving: false }));
ok('a press long ago does not cover a later change', !savesChoice({ choseAt: 1000, now: 1001 + CHOICE_MS, leaving: false }));
ok('nothing is saved while the page unloads', !savesChoice({ choseAt: 1000, now: 1500, leaving: true }));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
