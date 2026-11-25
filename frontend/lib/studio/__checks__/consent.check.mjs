// Run: node --experimental-strip-types lib/studio/__checks__/consent.check.mjs
import { askedToJoin, showConsentPrompt, takeWaitingFor, waitingMessage } from '../consentRules.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '—', JSON.stringify(got)); } };

const state = { stage: ['h', 'a', 'c'], needConsent: ['b', 'c'] };
ok('only on-stage people block a take', takeWaitingFor(state).join() === 'c', takeWaitingFor(state));
ok('no state, nothing waiting', takeWaitingFor(null).length === 0);
ok('an old server without the field blocks nothing', takeWaitingFor({ stage: ['h', 'a'] }).length === 0);
ok('asked and backstage', askedToJoin(state, 'b') && !askedToJoin(state, 'c') && !askedToJoin(state, 'a'));
ok('prompt for anyone who still has to agree', showConsentPrompt(state, 'b') && showConsentPrompt(state, 'c') && !showConsentPrompt(state, 'a') && !showConsentPrompt(state, ''));
ok('waiting wording', waitingMessage(['Sam']) === 'Waiting for Sam to agree to be recorded.' && waitingMessage(['Sam', 'Ana', 'Lu']) === 'Waiting for Sam, Ana and Lu to agree to be recorded.', waitingMessage(['Sam', 'Ana', 'Lu']));
ok('two names', waitingMessage(['Sam', 'Ana']) === 'Waiting for Sam and Ana to agree to be recorded.');
ok('nobody: empty', waitingMessage([]) === '');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
