// Live mic processing reports, voice-effect permission and live TTS lines (utils/liveAudio.ts), and
// what a guest's stage state carries of them (services/stageView.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/live-audio.check.ts

import { hasBlockedWord, liveAudioView, mayUseVoiceFx, moderationVariants, readAudioReport, readReports, readTtsLine, storedReport, TTS_MAX_CHARS, type AudioReport } from '../liveAudio';
import { wordMasker, DEFAULT_BLOCKED_WORDS } from '../../services/streamChat/sanitize';
import { stockVoice } from '../../services/liveTts';
import { guestStageView } from '../../services/stageView';
import type { StageState } from '../../services/stageState';
import { DEFAULT_SHOW } from '../showState';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`ok   ${name}\n`); } else { fail++; process.stdout.write(`FAIL ${name}${detail !== undefined ? ` \u2014 ${JSON.stringify(detail)}` : ''}\n`); }
}

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const G = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const full: AudioReport = { mode: 'full', gate: true, eq: 'clarity', deess: false, comp: 'light', limiter: true, fx: 'robot' };

check(typeof readAudioReport(full) === 'object', 'a full report reads');
check(typeof readAudioReport({ ...full, extra: 1 }) === 'string', 'an unknown field is refused');
check(typeof readAudioReport({ ...full, fx: 'clone:abc' }) === 'string', 'an unknown voice effect is refused (no clone ids)');
check(typeof readAudioReport({ ...full, gate: 'yes' }) === 'string', 'switches are booleans');
check(typeof readAudioReport(null) === 'string', 'nothing is refused');

check(mayUseVoiceFx('host', false) && mayUseVoiceFx('producer', false), 'host and producers may always use an effect');
check(!mayUseVoiceFx('guest', false) && mayUseVoiceFx('guest', true), 'a guest only while allowed');
check(storedReport(full, 'guest', false).fx === 'none' && storedReport(full, 'guest', true).fx === 'robot', 'a guest effect is dropped while not allowed');

const reports = readReports({ [A]: full, [G]: { ...full, fx: 'none' }, nope: full, $where: full });
check(Object.keys(reports).length === 2, 'reports keyed by user id only', Object.keys(reports));
const crew = liveAudioView(reports, false, true);
const guest = liveAudioView(reports, false, false);
check(Boolean(crew.reports?.[A]) && crew.fx[A] === 'robot' && !(G in crew.fx), 'crew view: every report, labels for effects only');
check(guest.reports === undefined && guest.fx[A] === 'robot', 'guest view: labels, never reports');

const state = { sessionId: 's', hostId: A, stage: [A, G], order: [A, G], looks: {}, producers: [], talks: [], talkback: [], scene: null, guestCan: { screen: true, chat: true, unmute: true }, mayUnmute: [], show: DEFAULT_SHOW, serverNow: 0, next: null, needConsent: [], rehearsal: null, hands: [], spotlight: null, presenters: [], recordSkip: [], mixMinus: false, liveAudio: crew } as unknown as StageState;
const seen = guestStageView(state, G) as unknown as { liveAudio?: { reports?: unknown; fx: Record<string, string>; guestsFx: boolean } };
check(seen.liveAudio !== undefined && seen.liveAudio.reports === undefined && seen.liveAudio.fx[A] === 'robot', 'a guest\'s stage state has labels and no reports', seen.liveAudio);

check(readTtsLine({ text: '  Welcome   back\neveryone ', voiceId: 'jenny' }).ok, 'a line with spaces and a new line reads');
const one = readTtsLine({ text: 'a\u202eb', voiceId: 'jenny' });
check(one.ok && one.text === 'a b', 'direction and control characters become spaces', one);
check(!readTtsLine({ text: 'x'.repeat(TTS_MAX_CHARS + 1), voiceId: 'jenny' }).ok, 'too long is refused');
check(!readTtsLine({ text: '   ', voiceId: 'jenny' }).ok, 'empty is refused');
const link = readTtsLine({ text: 'go to evil.com now', voiceId: 'jenny' });
check(!link.ok && link.code === 'link', 'links are refused');
check(!readTtsLine({ text: 'hi', voiceId: '../clone' }).ok && !readTtsLine({ text: 'hi', voiceId: 'Jenny Clone!' }).ok, 'a voice id of another shape is refused');
check(stockVoice('jenny') !== undefined && stockVoice('clone_123') === undefined && stockVoice('ana') !== undefined, 'only stock voices are read');

const mask = wordMasker([...DEFAULT_BLOCKED_WORDS, 'spoiler alert']);
for (const bad of ['shit happens', 'SH1T happens', 'shiiit', 's h i t', 's.h.i.t', 'what a spoiler alert', '\u017fhit']) check(hasBlockedWord(bad, mask), `blocked: ${bad}`, moderationVariants(bad));
for (const fine of ['welcome back everyone', 'this is a classic', 'shitake mushrooms are tasty', 'a b c']) check(!hasBlockedWord(fine, mask), `allowed: ${fine}`, moderationVariants(fine));

process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
