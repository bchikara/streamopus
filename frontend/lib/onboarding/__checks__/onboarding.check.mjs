// Run: node --experimental-strip-types lib/onboarding/__checks__/onboarding.check.mjs
// The start questions' defaults (lib/onboarding/defaults.ts) and the Getting started list (lib/onboarding/checklist.ts).
import { EVERYTHING, defaultsFor, isAnswers } from '../defaults.ts';
import { checklistFor, nextItem, showChecklist } from '../checklist.ts';
let fail = 0;
const t = (name, got, want) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) { fail++; console.log('FAIL', name, 'got', g, 'want', w); } else console.log('ok  ', name);
};

// Defaults.
t('skipped shows everything', defaultsFor(null), EVERYTHING);
t('podcast with guests', defaultsFor({ making: 'podcast', company: 'guests' }), {
  home: { goLive: false, book: true, guestLink: true, crew: true }, setupTemplate: 'podcast', countdownSec: 3, videoQuality: '1080p',
});
t('solo live stream', defaultsFor({ making: 'live', company: 'solo' }), {
  home: { goLive: true, book: false, guestLink: false, crew: false }, setupTemplate: 'gaming', countdownSec: 0, videoQuality: '720p',
});
t('webinar books even solo', defaultsFor({ making: 'webinar', company: 'solo' }).home, { goLive: true, book: true, guestLink: false, crew: false });
t('webinar counts down 5 s', defaultsFor({ making: 'webinar', company: 'guests' }).countdownSec, 5);
t('solo video starts blank', defaultsFor({ making: 'video', company: 'solo' }).setupTemplate, null);
t('meetings with guests use the panel', defaultsFor({ making: 'meetings', company: 'guests' }).setupTemplate, 'talk');
t('answers validated', [isAnswers({ making: 'podcast', company: 'solo' }), isAnswers({ making: 'radio', company: 'solo' }), isAnswers(null)], [true, false, false]);

// Checklist.
const none = { take: false, guest: false, edit: false, clip: false, live: false, scheduled: false };
const all = { take: true, guest: true, edit: true, clip: true, live: true, scheduled: true };
t('skipped: five items', checklistFor(null, none).map((i) => i.id), ['test', 'guest', 'edit', 'clip', 'air']);
t('solo has no guest item', checklistFor({ making: 'podcast', company: 'solo' }, none).map((i) => i.id), ['test', 'edit', 'clip', 'air']);
t('meetings have no clip item', checklistFor({ making: 'meetings', company: 'guests' }, none).map((i) => i.id), ['test', 'guest', 'edit', 'air']);
t('live stream item goes live', checklistFor({ making: 'live', company: 'solo' }, none).at(-1).action, { kind: 'goLive' });
t('podcast item schedules', checklistFor({ making: 'podcast', company: 'guests' }, none).at(-1).title, 'Schedule a session');
t('test take ticks the first item', checklistFor(null, { ...none, take: true }).map((i) => i.done), [true, false, false, false, false]);
t('a booking ticks go live or schedule', checklistFor(null, { ...none, scheduled: true }).at(-1).done, true);
t('next is the first not done', nextItem(checklistFor(null, { ...none, take: true })), 'guest');
t('nothing next when all done', nextItem(checklistFor(null, all)), undefined);

const state = (over) => ({ ask: false, newAccount: true, answers: null, skipped: false, checklistDismissed: false, facts: none, ...over });
t('new account sees it', showChecklist(state({})), true);
t('dismissed hides it', showChecklist(state({ checklistDismissed: true })), false);
t('all done hides it', showChecklist(state({ facts: all })), false);
t('solo with everything but a guest is done', showChecklist(state({ answers: { making: 'podcast', company: 'solo' }, facts: { ...all, guest: false } })), false);
t('older account with takes does not see it', showChecklist(state({ newAccount: false, facts: { ...none, take: true } })), false);
t('older account without takes sees it', showChecklist(state({ newAccount: false })), true);
t('not loaded hides it', showChecklist(null), false);

if (fail) { console.log(`${fail} failed`); process.exit(1); }
