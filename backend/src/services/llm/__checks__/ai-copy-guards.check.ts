// Guards on short AI copy, no key and no network.
//
//   run (from backend/):  npx tsx src/services/llm/__checks__/ai-copy-guards.check.ts
//
// Asserts: numbers and currency symbols the transcript never says are found
// ("$39" for "39 pounds", "2.5 times"), spelled-out numbers count as said;
// the clip-post check and moment-hook check ask again for such answers; a
// long caption keeps its whole sentences; the eval refuses to run without
// --spend-ok (the paid-API gate).

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { figuresProblem, unsaidFigures } from '../factCheck';
import { copyProblem, fitSentences } from '../../publisher/copy';
import { hooksProblem } from '../../momentScore/momentAi';

const said = 'The Samson Q2U, 39 pounds, sounded the same. I did a blind test with six friends and 4 of the 6 picked it. It took twenty minutes.';

assert.deepEqual(unsaidFigures('A 39 pound mic won', said), []);
assert.deepEqual(unsaidFigures('A $39 mic won', said), ['$']);
assert.deepEqual(unsaidFigures('2.5 times cheaper', said), ['2.5']);
assert.deepEqual(unsaidFigures('6 friends, 20 minutes', said), []);
assert.deepEqual(unsaidFigures('Costs £39', said), []);
assert.equal(figuresProblem('4 of 6 picked it', said), null);
process.stdout.write('ok  unsaid numbers and currencies found; spelled-out numbers count\n');

assert.equal(copyProblem({ title: 'A $39 mic', caption: 'ok', hashtags: [] }, said)?.message.includes('$'), true);
assert.equal(copyProblem({ title: 'A 39 pound mic', caption: 'ok', hashtags: [] }, said), null);
assert.equal(copyProblem({ title: ' ', caption: 'ok', hashtags: [] }, said)?.code, 'no-title');
const hooks = [{ id: 'm1', text: said, durationSec: 20, hints: [] }];
assert.equal(hooksProblem(hooks, [{ id: 'm1', hook: 'The $39 mic won' }])?.message.startsWith('Hook for m1'), true);
assert.equal(hooksProblem(hooks, [{ id: 'm1', hook: 'The 39 pound mic won' }]), null);
process.stdout.write('ok  clip post and moment hook checks ask again for unsaid figures\n');

const long = 'We looked at every customer who cancelled in month one. Almost always, they never sent a first invoice. Those who sent one in 7 days stayed at twice the rate. So we changed what we measure.';
const fitted = fitSentences(long, 120);
assert.ok(fitted.length <= 120 && fitted.endsWith('.') && !fitted.includes('…'), fitted);
assert.equal(fitSentences('short one.', 200), 'short one.');
assert.ok(fitSentences('x'.repeat(300), 200).length <= 200);
process.stdout.write('ok  long captions keep whole sentences\n');

const gate = spawnSync('npx', ['tsx', 'src/services/llm/__eval__/run.ts'], { encoding: 'utf8', env: { ...process.env, ANTHROPIC_API_KEY: '' } });
assert.equal(gate.status, 2, gate.stderr);
assert.match(gate.stderr, /--spend-ok/);
process.stdout.write('ok  the AI quality eval refuses to run without --spend-ok\n');
