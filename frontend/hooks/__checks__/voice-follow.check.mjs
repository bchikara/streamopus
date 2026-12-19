// run: node hooks/__checks__/voice-follow.check.mjs
// Bundles the real matcher from hooks/useVoiceFollow.ts and checks the rules
// that keep a voice-following prompter from jumping (see the hook's header).
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outFile = path.join(root, 'node_modules', '.cue-check', 'voice-follow.mjs');
execSync(`npx --no-install esbuild hooks/useVoiceFollow.ts --bundle --platform=node --format=esm --outfile="${outFile}" --log-level=error --external:react`, { cwd: root });
const mod = await import(outFile);
const { matchPosition, normalise } = mod;
const words = (s) => s.split(/\s+/).map(normalise).filter(Boolean);
const script = words("Welcome to Game Night. Tonight we have three questions for our guest. One: how did you start? Two: what changed? Three: what's next for the show tonight?");
let pass = 0, fail = 0;
const ok = (name, got, want) => { if (got === want) pass++; else { fail++; console.log('FAIL', name, 'got', got, 'want', want); } };
ok('follows two spoken words', matchPosition(script, words('welcome to'), 0), 1);
ok('moves along the script', matchPosition(script, words('we have three'), 4), 7);
ok('one short word is not enough', matchPosition(script, words('the'), 10), null);
ok('a long word right ahead is enough', matchPosition(script, words('questions'), 7), 8);
const long = [...script, ...words('filler '.repeat(30)), ...words('and finally the closing remarks')];
ok('never leaps past the look-ahead window', matchPosition(long, words('the closing remarks'), 0), null);
ok('but finds it once close', matchPosition(long, words('the closing remarks'), long.length - 6), long.length - 1);
ok('a repeated word stays near, not far', matchPosition(script, words('tonight we'), 3), 5);
ok('does not go far back', matchPosition(script, words('welcome to'), 20), null);
ok('nothing heard, no move', matchPosition(script, [], 3), null);
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
