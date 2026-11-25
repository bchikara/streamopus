// Standalone check for the recording consent rules (utils/recordingConsent.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/recording-consent.check.ts
//
// Asserts: the line names the host; who goes on stage and who is asked; who still has to agree
// (never the host, never a producer, once each); only people on stage block a take; the waiting
// message; the country header (two letters, never an IP); the host's terms link (https only).

import {
  blockingTake, cleanTermsUrl, consentLine, countryFrom, needingConsent, splitForStage, waitingMessage,
} from '../recordingConsent';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

t('line names the host', consentLine('Maya') === "This show is recorded. By joining the stage you agree to be recorded and to Maya's use of the recording.");
t('no host name: "the host"', consentLine('  ').includes("to the host's use") && consentLine('someone').includes("the host's"));

const consented = new Set(['a']);
const split = splitForStage(['a', 'b', 'c'], consented);
t('agreed guest goes on, the others are asked', split.on.join() === 'a' && split.ask.join() === 'b,c');

const base = { hostId: 'h', guests: ['a', 'b', 'c', 'd'], consented: new Set(['a']) };
t('asked guests without consent need it', needingConsent({ ...base, stage: ['h'], asked: ['b'] }).join() === 'b');
t('on stage without consent needs it (legacy seat)', needingConsent({ ...base, stage: ['h', 'c'], asked: [] }).join() === 'c');
t('the host never needs it', needingConsent({ ...base, stage: ['h'], asked: ['h'] }).length === 0);
t('agreed guests never need it', needingConsent({ ...base, stage: ['h', 'a'], asked: ['a'] }).length === 0);
t('a producer (not a guest) is never listed', needingConsent({ ...base, guests: ['a'], stage: ['h'], asked: ['p'] }).length === 0);
t('listed once when both asked and on stage', needingConsent({ ...base, stage: ['h', 'b'], asked: ['b'] }).join() === 'b');

t('only people on stage block a take', blockingTake(['h', 'c'], ['b', 'c']).join() === 'c');
t('nobody waiting: take starts', blockingTake(['h', 'a'], []).length === 0);

t('one name', waitingMessage(['Sam']) === 'Waiting for Sam to agree to be recorded.');
t('two names', waitingMessage(['Sam', 'Ana']) === 'Waiting for Sam and Ana to agree to be recorded.');
t('three names', waitingMessage(['Sam', 'Ana', 'Lu']) === 'Waiting for Sam, Ana and Lu to agree to be recorded.');
t('nobody: empty', waitingMessage([]) === '');

t('Cloudflare country', countryFrom({ 'cf-ipcountry': 'de' }) === 'DE');
t('Vercel country', countryFrom({ 'x-vercel-ip-country': 'US' }) === 'US');
t('unknown / Tor / junk: nothing', countryFrom({ 'cf-ipcountry': 'XX' }) === undefined && countryFrom({ 'cf-ipcountry': 'T1' }) === undefined && countryFrom({ 'cf-ipcountry': '1.2.3.4' }) === undefined);
t('no header: nothing (an IP is never read)', countryFrom({ 'x-forwarded-for': '1.2.3.4' }) === undefined);

t('https terms link kept', cleanTermsUrl('https://maya.show/guest-terms') === 'https://maya.show/guest-terms');
t('empty clears', cleanTermsUrl('') === null && cleanTermsUrl(null) === null);
t('http, javascript, credentials and junk refused', [
  'http://maya.show/terms', 'javascript:alert(1)', 'https://u:p@maya.show/', 'not a url', 42, `https://x.io/${'a'.repeat(300)}`,
].every((v) => cleanTermsUrl(v) === undefined));

process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
