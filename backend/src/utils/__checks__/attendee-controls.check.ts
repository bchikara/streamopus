// Standalone check for the attendee controls (utils/attendeeControls.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/attendee-controls.check.ts
//
// Asserts: the hand queue is first up first, keeps your place on a second raise, drops removed people;
// Mute all reaches guests only and unmuting follows "Host must allow unmute"; the spotlight forces the
// stream's people slots to one person on stage and clears when they leave it; presenters may share;
// and who may use each control.

import {
  activeSpotlight, spotlightCandidates, handOrder, lowerHand, mayShareScreen, mayUnmuteSelf, mayUse, muteAllTargets, raiseHand, readHands,
  spotlightOrder, visibleHands, type Control, type Role,
} from '../attendeeControls';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};
const ids = (q: Array<{ userId: string }>) => q.map((h) => h.userId).join(',');

const A = 'a'.repeat(24), B = 'b'.repeat(24), C = 'c'.repeat(24), H = 'f'.repeat(24), P = 'e'.repeat(24);

let q = raiseHand([], B, 10);
q = raiseHand(q, A, 20);
q = raiseHand(q, C, 30);
t('queue is first up, first in line', ids(q) === [B, A, C].join(','));
q = raiseHand(q, B, 99);
t('raising again keeps your place', ids(q) === [B, A, C].join(',') && q[0].at === 10);
t('lowering removes only that hand', ids(lowerHand(q, A)) === [B, C].join(','));
t('equal times are stable', ids(handOrder([{ userId: B, at: 5 }, { userId: A, at: 5 }])) === [A, B].join(','));
t('removed people drop out', ids(visibleHands(q, new Set([A, C]))) === [A, C].join(','));
const stored = readHands([{ userId: C, at: new Date(30) }, { userId: A, at: 20 }, { userId: C, at: 5 }, { userId: 'bad', at: 1 }, null]);
t('stored queue: deduped to the earliest, invalid dropped, ordered', ids(stored) === [C, A].join(',') && stored[0].at === 5);

const crew = [{ userId: A, role: 'guest' as const }, { userId: P, role: 'producer' as const }, { userId: B, role: 'guest' as const }];
t('mute all: guests only, never host or producer', muteAllTargets({ hostId: H, crew, caller: H }).join(',') === [A, B].join(','));
t('mute all: never the caller', !muteAllTargets({ hostId: H, crew, caller: A }).includes(A));
t('guest may unmute when guests may', mayUnmuteSelf({ role: 'guest', guestsMayUnmute: true, askedToUnmute: false }));
t('host must allow unmute: guest held', !mayUnmuteSelf({ role: 'guest', guestsMayUnmute: false, askedToUnmute: false }));
t('host must allow unmute: asked guest may', mayUnmuteSelf({ role: 'guest', guestsMayUnmute: false, askedToUnmute: true }));
t('host and producer always may', mayUnmuteSelf({ role: 'host', guestsMayUnmute: false, askedToUnmute: false }) && mayUnmuteSelf({ role: 'producer', guestsMayUnmute: false, askedToUnmute: false }));

const order = [H, A, B];
t('spotlight forces the layout to one person', spotlightOrder(order, A).join(',') === A);
t('no spotlight: everyone in their seats', spotlightOrder(order, null).join(',') === order.join(','));
t('spotlight on someone not on stage is ignored', spotlightOrder(order, C).join(',') === order.join(','));
t('spotlight clears when they leave the stage', activeSpotlight(A, [H, B]) === null && activeSpotlight(A, [H, A]) === A);
// A meeting has no stage (live-large-meetings, merge test 2026-12-18): anyone seated may hold the spotlight.
const inMeeting = spotlightCandidates({ meeting: true, stage: [H], hostId: H, crew: [A, B] });
t('meeting: a seated guest keeps the spotlight with an empty stage', activeSpotlight(A, inMeeting) === A);
t('meeting: someone no longer seated loses it', activeSpotlight(C, inMeeting) === null);
t('show: the stage still decides', activeSpotlight(A, spotlightCandidates({ meeting: false, stage: [H], hostId: H, crew: [A, B] })) === null);

t('presenter may share while guests may not', mayShareScreen({ role: 'guest', guestsMayShare: false, presenter: true }));
t('plain guest may not share when off', !mayShareScreen({ role: 'guest', guestsMayShare: false, presenter: false }));

const use = (control: Control, actor: Role | null, target: Role | null, self = false) => mayUse({ control, actor, target, self });
t('host: rehearsal, mute all', use('rehearsal', 'host', null) && use('mute-all', 'host', null));
t('producer: rehearsal, mute all, spotlight a guest', use('rehearsal', 'producer', null) && use('mute-all', 'producer', null) && use('spotlight', 'producer', 'guest'));
t('guest: no rehearsal, mute all, spotlight, presenter, bring on', !use('rehearsal', 'guest', null) && !use('mute-all', 'guest', null) && !use('spotlight', 'guest', 'guest') && !use('presenter', 'guest', 'guest') && !use('bring-on', 'guest', 'guest'));
t('outsider: nothing', !use('raise-hand', null, null, true) && !use('mute-all', null, null));
t('spotlight the host allowed, a producer never', use('spotlight', 'host', 'host', true) && !use('spotlight', 'host', 'producer'));
t('presenter only for guests', use('presenter', 'host', 'guest') && !use('presenter', 'host', 'producer'));
t('bring on / backstage only guests', use('bring-on', 'producer', 'guest') && !use('backstage', 'producer', 'producer'));
t('anyone lowers their own hand', use('lower-hand', 'guest', 'guest', true));
t('guest cannot lower another hand', !use('lower-hand', 'guest', 'guest'));
t('producer cannot lower a producer hand, host can', !use('lower-hand', 'producer', 'producer') && use('lower-hand', 'host', 'producer'));
t('raise hand only for yourself', use('raise-hand', 'guest', 'guest', true) && !use('raise-hand', 'host', 'guest'));
t('clear spotlight: crew only', use('clear-spotlight', 'producer', null) && !use('clear-spotlight', 'guest', null));

if (failed) {
  process.stdout.write(`\n${failed} attendee control check(s) failed\n`);
  process.exit(1);
}
process.stdout.write('\nattendee control checks passed\n');
