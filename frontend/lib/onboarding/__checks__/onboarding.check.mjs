// Run: node --experimental-strip-types lib/onboarding/__checks__/onboarding.check.mjs
// The start questions' defaults (lib/onboarding/defaults.ts) and the Getting started list (lib/onboarding/checklist.ts).
import { EVERYTHING, defaultsFor, isAnswers } from '../defaults.ts';
import { checklistFor, nextItem, progressOf, showChecklist } from '../checklist.ts';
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

// Checklist (4 items, opened from the app bar launcher, never by itself).
const none = { take: false, guest: false, edit: false, clip: false, live: false, scheduled: false, clips: false, posted: false };
const all = { take: true, guest: true, edit: true, clip: true, live: true, scheduled: true, clips: true, posted: true };
t('four items, in order', checklistFor(null, none).map((i) => i.id), ['take', 'clips', 'post', 'guest']);
t('answers do not change the list', checklistFor({ making: 'meetings', company: 'solo' }, none).map((i) => i.id), ['take', 'clips', 'post', 'guest']);
t('a take or an upload ticks the first item', checklistFor(null, { ...none, take: true }).map((i) => i.done), [true, false, false, false]);
t('suggested clips tick get clips', checklistFor(null, { ...none, clips: true }).find((i) => i.id === 'clips').done, true);
t('a published post ticks publish', checklistFor(null, { ...none, posted: true }).find((i) => i.id === 'post').done, true);
t('an invited or joined guest ticks invite', checklistFor(null, { ...none, guest: true }).find((i) => i.id === 'guest').done, true);
t('older server without clips falls back to kept clips', checklistFor(null, { take: false, guest: false, edit: false, clip: true, live: false, scheduled: false }).find((i) => i.id === 'clips').done, true);
t('an edit or a live alone ticks nothing', checklistFor(null, { ...none, edit: true, live: true, scheduled: true }).some((i) => i.done), false);
t('progress counts', progressOf(checklistFor(null, { ...none, take: true, guest: true })), { done: 2, total: 4 });
t('next is the first not done', nextItem(checklistFor(null, { ...none, take: true })), 'clips');
t('nothing next when all done', nextItem(checklistFor(null, all)), undefined);

const state = (over) => ({ ask: false, newAccount: true, answers: null, skipped: false, checklistDismissed: false, facts: none, ...over });
t('launcher shows for a new account', showChecklist(state({})), true);
t('dismissed hides it', showChecklist(state({ checklistDismissed: true })), false);
t('all done hides it', showChecklist(state({ facts: all })), false);
t('older account still has the launcher until done', showChecklist(state({ newAccount: false, facts: { ...none, take: true } })), true);
t('not loaded hides it', showChecklist(null), false);

if (fail) { console.log(`${fail} failed`); process.exit(1); }
