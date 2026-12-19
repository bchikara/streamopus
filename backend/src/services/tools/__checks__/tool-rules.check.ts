/**
 * Tool and automatic-results rules (services/tools/toolRules.ts): what one
 * press of each tool starts, where its result opens, and when the automatic
 * transcript (then clips and chapters) starts after an upload or a take.
 * Pure: no database.
 *
 *   run: npx tsx src/services/tools/__checks__/tool-rules.check.ts
 */
import { autoDecision, isToolId, TOOL_IDS, TOOL_TAB, toolMessage, toolStep, type AutoInput } from '../toolRules';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

// Ids.
check(TOOL_IDS.length === 6, 'six tools');
check(TOOL_IDS.every(isToolId) && !isToolId('delete') && !isToolId({ $ne: 1 }), 'only known tool ids pass');
check(TOOL_IDS.every((t) => Boolean(TOOL_TAB[t])), 'every tool lands on a tab');
check(TOOL_TAB.clips === 'moments' && TOOL_TAB['clean-audio'] === 'overview' && TOOL_TAB.transcript === 'transcript', 'clips land on Moments, clean audio on Overview');

// Steps.
const none = { hasTranscript: false, transcriptBusy: false };
const busy = { hasTranscript: false, transcriptBusy: true };
const done = { hasTranscript: true, transcriptBusy: false };
for (const t of TOOL_IDS.filter((x) => x !== 'clean-audio')) {
  check(toolStep(t, none) === 'transcript', `${t} without a transcript starts the transcript`);
  check(toolStep(t, busy) === 'wait', `${t} while the transcript is written waits (no second start)`);
}
check(toolStep('clean-audio', none) === 'enhance' && toolStep('clean-audio', done) === 'enhance', 'clean audio never needs the transcript');
check(toolStep('clips', done) === 'clips', 'clips with a transcript run detection');
check(toolStep('chapters', done) === 'chapters', 'chapters with a transcript are made');
check(toolStep('transcript', done) === 'open' && toolStep('captions', done) === 'open' && toolStep('translate', done) === 'open', 'transcript, captions and translate with a transcript open the page');
check(TOOL_IDS.every((t) => toolMessage(t, toolStep(t, none)).length > 10 && toolMessage(t, toolStep(t, done)).length > 10), 'every outcome has a sentence');
check(/Clips follow/.test(toolMessage('clips', 'transcript')), 'clips says the transcript comes first');

// Automatic results.
const base: AutoInput = { serverOn: true, userOn: true, hasSound: true, hasTranscript: false, transcriptBusy: false };
check(autoDecision(base).run, 'on by default with sound and no transcript');
const reason = (i: Partial<AutoInput>) => { const d = autoDecision({ ...base, ...i }); return d.run ? 'run' : d.reason; };
check(reason({ serverOn: false }) === 'server-off', 'server switch off wins');
check(reason({ userOn: false }) === 'user-off', 'the person turned it off');
check(reason({ hasSound: false }) === 'no-sound', 'no sound, nothing to transcribe');
check(reason({ hasTranscript: true }) === 'done', 'never twice: a transcript exists');
check(reason({ transcriptBusy: true }) === 'busy', 'never twice: one is being written');
check(reason({ userOn: false, serverOn: false }) === 'server-off', 'server off reported first');

process.stdout.write(`${failed ? 'FAIL' : 'ok'} tool-rules: ${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
