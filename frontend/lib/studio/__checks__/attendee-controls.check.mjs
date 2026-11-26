// Run: node --experimental-strip-types lib/studio/__checks__/attendee-controls.check.mjs
// Rehearsal status line, spotlight layout override, hand queue order, per-person controls and their events,
// and the hand-button sync that never undoes a click the server has not seen yet.
import { actionEvent, handRows, handSyncStep, personItems, rehearsalLine, spotlightOrder } from '../attendeeControls.ts';

let fail = 0;
const t = (name, got, want) => { if (got !== want) { fail++; console.log('FAIL', name, 'got', got); } else console.log('ok  ', name); };

t('no rehearsal: no line', rehearsalLine({ on: false, record: false, since: 0 }, 'host'), null);
t('rehearsal title for everyone', rehearsalLine({ on: true, record: false, since: 1 }, 'guest')?.title, 'Rehearsal · not live');
t('crew detail: nothing streamed or recorded', rehearsalLine({ on: true, record: false, since: 1 }, 'host')?.detail, 'Nothing is streamed or recorded.');
t('recorded rehearsal says takes are kept', rehearsalLine({ on: true, record: true, since: 1 }, 'producer')?.detail.includes('rehearsal takes'), true);

t('spotlight: one person', spotlightOrder(['h', 'a', 'b'], 'a').join(), 'a');
t('spotlight cleared: everyone', spotlightOrder(['h', 'a', 'b'], null).join(), 'h,a,b');
t('spotlight on someone off stage: ignored', spotlightOrder(['h', 'a'], 'z').join(), 'h,a');

const names = new Map([['a', 'Ana'], ['b', 'Ben'], ['c', 'Cy']]);
const rows = handRows([{ userId: 'c', at: 30 }, { userId: 'a', at: 10 }, { userId: 'gone', at: 5 }, { userId: 'b', at: 20 }], names, ['b']);
t('hand queue first up first', rows.map((r) => r.name).join(), 'Ana,Ben,Cy');
t('hand queue numbered from 1', rows.map((r) => r.position).join(), '1,2,3');
t('hand queue: people who left drop out', rows.some((r) => r.userId === 'gone'), false);
t('hand queue knows who is on stage', rows[1].onStage, true);

const base = { viewer: 'host', targetRole: 'guest', onStage: true, spotlit: false, presenter: false, handUp: false, live: true };
t('guest on stage: backstage, spotlight, presenter', personItems(base).map((x) => x.action).join(), 'backstage,spotlight,make-presenter');
t('guest backstage: bring on, presenter', personItems({ ...base, onStage: false }).map((x) => x.action).join(), 'bring-on,make-presenter');
t('spotlit presenter with hand up', personItems({ ...base, spotlit: true, presenter: true, handUp: true }).map((x) => x.action).join(), 'backstage,clear-spotlight,remove-presenter,lower-hand');
t('host tile: spotlight only', personItems({ ...base, targetRole: 'host' }).map((x) => x.action).join(), 'spotlight');
t('guests get no controls', personItems({ ...base, viewer: 'guest' }).length, 0);
t('producers are never targets', personItems({ ...base, targetRole: 'producer' }).length, 0);

t('backstage uses stage:set off', JSON.stringify(actionEvent('backstage', 'a')), JSON.stringify({ event: 'stage:set', payload: { userId: 'a', on: false } }));
t('bring on uses the queue event', actionEvent('bring-on', 'a').event, 'hand:bring-on');
t('clear spotlight sends null', actionEvent('clear-spotlight', 'a').payload.userId, null);
t('presenter on', actionEvent('make-presenter', 'a').payload.on, true);

t('host lowered my hand: toggle down', handSyncStep(true, false, true), 'toggle');
t('reload with hand still up: toggle up', handSyncStep(undefined, true, false), 'toggle');
t('my click not seen yet: leave it', handSyncStep(false, false, true), 'none');
t('server caught up: nothing', handSyncStep(false, true, true), 'none');

if (fail) { console.log(`\n${fail} failed`); process.exit(1); }
console.log('\nattendee controls: all passed');
