// Standalone check for the studio live transcript's rules (utils/liveTranscriptRules.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/live-transcript.check.ts
//
// Asserts: windows are taken only while a take records with the transcript on (never in
// meetings, never paused); a window lands on the take's clock with the time before the
// take and the pauses cut out; a client clock that is minutes off still lands right;
// nonsense timings are refused; a highlight sits at the line's end with a label cut on a
// word edge to the Marker's 120 characters.

import { highlightAtMs, highlightLabel, liveKey, liveKeyParts, liveVerdict, maySendAudio, takeWindow } from '../liveTranscriptRules';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (ok) passed++; else failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

const rec = { kind: 'show', liveTranscript: true, recordingActive: true, recordingStartTime: new Date(1_000_000), activeRecordingId: 'take-1', recordingPausedAt: null };
t('on and recording: ok', liveVerdict(rec) === 'ok');
t('off: refused', liveVerdict({ ...rec, liveTranscript: false }) === 'off');
t('no take: refused', liveVerdict({ ...rec, recordingActive: false }) === 'not-recording');
t('take without id: refused', liveVerdict({ ...rec, activeRecordingId: null }) === 'not-recording');
t('paused: refused', liveVerdict({ ...rec, recordingPausedAt: new Date(1_010_000) }) === 'paused');
t('meeting: refused (it has its own transcript)', liveVerdict({ ...rec, kind: 'meeting' }) === 'meeting');

// Client clock equal to the server's: the take started at 1,000,000.
const start = 1_000_000;
const w1 = takeWindow({ start: 1_030_000, dur: 8000, sent: 1_038_100 }, 1_038_100, start, []);
t('window on the take clock', w1?.startMs === 30_000 && w1.durationMs === 8000, JSON.stringify(w1));
// Client clock 3 minutes behind: mapped at receipt.
const skew = -180_000;
const w2 = takeWindow({ start: 1_030_000 + skew, dur: 8000, sent: 1_038_100 + skew }, 1_038_100, start, []);
t('client clock minutes off: same place', w2?.startMs === 30_000, JSON.stringify(w2));
// A 10 s pause from 1,010,000 to 1,020,000 is not in the take.
const w3 = takeWindow({ start: 1_030_000, dur: 8000, sent: 1_038_100 }, 1_038_100, start, [{ from: 1_010_000, to: 1_020_000 }]);
t('pause cut out of the line time', w3?.startMs === 20_000, JSON.stringify(w3));
// Window started 2 s before the take: placed at 0.
const w4 = takeWindow({ start: 998_000, dur: 8000, sent: 1_006_000 }, 1_006_000, start, []);
t('window straddling the take start begins at 0', w4?.startMs === 0, JSON.stringify(w4));
t('window that ended before the take: refused', takeWindow({ start: 990_000, dur: 8000, sent: 998_000 }, 998_000, start, []) === null);
t('nonsense timing refused', takeWindow({ start: Number.NaN, dur: 8000, sent: 1 }, 1, start, []) === null);
t('too long window refused', takeWindow({ start: 1_030_000, dur: 60_000, sent: 1_090_000 }, 1_090_000, start, []) === null);
t('start after send refused', takeWindow({ start: 1_040_000, dur: 8000, sent: 1_030_000 }, 1_030_000, start, []) === null);

t('highlight at the line end', highlightAtMs({ startMs: 4000, endMs: 9500 }) === 9500);
t('highlight never before 0', highlightAtMs({ startMs: -5, endMs: -1 }) === 0);
t('short label kept', highlightLabel('  The launch is   Thursday. ') === 'The launch is Thursday.');
const long = highlightLabel(`${'word '.repeat(40)}end`);
t('long label cut on a word edge within 120', long.length <= 120 && long.endsWith('…') && !long.includes('wor…'), `${long.length}`);

// Who may send audio (security review 2026-12-11).
const room = { userId: 'host', stage: ['g1', 'g2'], stageAsk: ['g2'], removed: ['g3'] };
t('the host may send', maySendAudio(room, 'host'));
t('a guest on stage may send', maySendAudio(room, 'g1'));
t('asking to come on is not on stage', !maySendAudio(room, 'g2'));
t('removed is refused', !maySendAudio({ ...room, stage: ['g3'] }, 'g3'));
t('backstage is refused', !maySendAudio(room, 'g9'));
// Stitch keys: the session is part of the key, and a take id with any character never crosses sessions.
t('same take, two sessions: two keys', liveKey('s1', 'take', 'u') !== liveKey('s2', 'take', 'u'));
t('separator in a take id cannot forge another key', liveKey('s1', 'a:b', 'u') !== liveKey('s1', 'a', 'b:u'));
const parts = liveKeyParts(liveKey('s1', 'a"],["x', 'u'));
t('key parts read back exactly', parts?.sessionId === 's1' && parts.takeId === 'a"],["x' && parts.userId === 'u', JSON.stringify(parts));
t('garbage key reads as null', liveKeyParts('not json') === null && liveKeyParts('["a","b"]') === null);

process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
