// Pure check of the media bin's rules (../rules.ts): names, "New folder 2", uploads vs takes, which folder an
// item is in, and the words when an upload in use cannot be removed.
//
//   run (from backend/):  npx tsx src/services/mediaBin/__checks__/media-bin-rules.check.ts

import { cleanName, isUpload, MAX_FOLDER_NAME, nextFolderName, placement, usedMessage } from '../rules';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; return; }
  fail++;
  process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`);
}

check(cleanName('  B-roll   shots \n', 80) === 'B-roll shots', 'spaces collapsed and trimmed');
check(cleanName('', 80) === null && cleanName('   ', 80) === null && cleanName(42, 80) === null, 'empty or not text: no name');
check(cleanName('x'.repeat(200), MAX_FOLDER_NAME)?.length === MAX_FOLDER_NAME, 'cut to the limit');
check(cleanName('a\u0000b', 80) === 'a b', 'control characters dropped');

check(nextFolderName([]) === 'New folder', 'first folder');
check(nextFolderName(['New folder']) === 'New folder 2', 'second folder');
check(nextFolderName(['new folder', 'New folder 2', 'Interviews']) === 'New folder 3', 'case-insensitive, skips taken numbers');

check(isUpload({ prep: { state: 'ready' } }) && isUpload({ still: { width: 1, height: 1 } }), 'uploads and pictures are added files');
check(!isUpload({}), 'a studio take is not');

const where = placement([{ id: 'f1', items: ['a', 'b', 'gone'] }, { id: 'f2', items: ['b', 'c'] }], new Set(['a', 'b', 'c']));
check(where.get('a') === 'f1' && where.get('b') === 'f1' && where.get('c') === 'f2', 'first folder listing an item wins');
check(!where.has('gone'), 'deleted media is ignored');

const one = usedMessage('Drone.mp4', [{ name: 'Teaser' }]);
check(one === 'Drone.mp4 is used in the edit "Teaser". Take it out of that edit first, then remove it.', 'one edit named', one);
const two = usedMessage('Drone.mp4', [{ name: 'A' }, { name: 'B' }]);
check(two === 'Drone.mp4 is used in 2 edits: "A" and "B". Take it out of those edits first, then remove it.', 'two edits named', two);
const many = usedMessage('Drone.mp4', [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }, { name: 'E' }]);
check(many.includes('5 edits: "A", "B", "C" and 2 more'), 'many edits: three named and a count', many);

process.stdout.write(`${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
