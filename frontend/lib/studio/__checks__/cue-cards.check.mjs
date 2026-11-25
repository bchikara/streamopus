// Run: node --experimental-strip-types lib/studio/__checks__/cue-cards.check.mjs
// "@Sam wrap up" in chat becomes a cue card for Sam; presets and the length cap.
import { clampCue, CUE_PRESETS, CUE_TEXT_MAX, cueToLabel, parseCueMention } from '../cueCards.ts';
let fail = 0;
const t = (name, got, want) => { if (got !== want) { fail++; console.log('FAIL', name, 'got', got); } else console.log('ok  ', name); };
const people = [{ userId: 's1', name: 'Sam' }, { userId: 's2', name: 'Sam Lee' }, { userId: 'a1', name: 'Ana' }];

t('@Sam with a cue', parseCueMention('@Sam wrap up', people)?.to, 's1');
t('the cue text', parseCueMention('@Sam wrap up', people)?.text, 'wrap up');
t('longest name wins', parseCueMention('@Sam Lee you are next', people)?.to, 's2');
t('case does not matter', parseCueMention('@ana look up', people)?.to, 'a1');
t('a comma after the name', parseCueMention('@Ana, speak up', people)?.text, 'speak up');
t('a name must end at a word break', parseCueMention('@Samantha hi', people), null);
t('no cue after the name', parseCueMention('@Sam   ', people), null);
t('an unknown name', parseCueMention('@Bob hi', people), null);
t('not a mention', parseCueMention('hello @Sam', people), null);
t('@guests reaches all guests', parseCueMention('@guests 2 minutes', people)?.to, 'guests');
t('long cue capped', parseCueMention(`@Sam ${'x'.repeat(200)}`, people)?.text.length, CUE_TEXT_MAX);
t('clamp collapses spaces', clampCue('a   b'), 'a b');
t('label for guests', cueToLabel('guests', people), 'all guests');
t('label for a person', cueToLabel('a1', people), 'Ana');
t('the five presets', CUE_PRESETS.length, 5);
t('presets fit the cap', CUE_PRESETS.every((p) => p.length <= CUE_TEXT_MAX), true);

console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
