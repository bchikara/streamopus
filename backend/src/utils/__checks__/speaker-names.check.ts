// Standalone check for speaker names and merges on the server (utils/speakerNames.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/speaker-names.check.ts
//
// Reading a request, rename, merge, split, whole lists for undo, loops
// refused; namedWords (what burned-in captions and chapters read) shows the
// names and leaves the stored words alone; the filler ranges the transcript
// endpoint sends; and the frontend copy (lib/edit/speakers.ts) still holds
// the same code.

import fs from 'node:fs';
import path from 'node:path';
import { applySpeakerChange, cleanSpeakerList, namedWords, readSpeakerChange, speakerLabels, speakerName, type SpeakerEntry } from '../speakerNames';
import { findFillers } from '../cleanupDetect';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const words = [
  { start: 0, end: 0.3, text: 'Hello', speaker: 'A' },
  { start: 0.4, end: 0.7, text: 'um,', speaker: 'A' },
  { start: 1.2, end: 1.5, text: 'there.', speaker: 'A' },
  { start: 2, end: 2.3, text: 'Hi', speaker: 'B' },
  { start: 2.4, end: 2.7, text: 'again.', speaker: 'C' },
];
const labels = new Set(speakerLabels(words));

check(readSpeakerChange(null) === 'Say which speaker.', 'empty body refused');
check(typeof readSpeakerChange({ id: 'A' }) === 'string', 'a change with nothing in it refused');
check(typeof readSpeakerChange({ id: 'A', name: 5 }) === 'string', 'a name that is not text refused');
const read = readSpeakerChange({ id: 'A', name: null });
check(typeof read !== 'string' && read.name === null, 'a null name is read (back to the label)');

let list = applySpeakerChange([], labels, { id: 'A', name: 'Ana' }) as SpeakerEntry[];
list = applySpeakerChange(list, labels, { id: 'C', sameAs: 'B' }) as SpeakerEntry[];
list = applySpeakerChange(list, labels, { id: 'B', name: 'Ben' }) as SpeakerEntry[];
check(speakerName(list, 'A') === 'Ana' && speakerName(list, 'C') === 'Ben', 'rename and merge', list);
check(typeof applySpeakerChange(list, labels, { id: 'B', sameAs: 'C' }) === 'string', 'merge into someone already the same person refused');
check(typeof applySpeakerChange(list, labels, { id: 'Z', name: 'x' }) === 'string', 'unknown label refused');

const shown = namedWords(words, list);
check(shown[0].speaker === 'Ana' && shown[4].speaker === 'Ben' && shown[3].speaker === 'Ben', 'namedWords shows the names', shown);
check(words[0].speaker === 'A' && words[4].speaker === 'C', 'namedWords leaves the stored words alone');
check(shown.every((w, i) => w.start === words[i].start && w.end === words[i].end && w.text === words[i].text), 'namedWords keeps times and text');
check(namedWords(words, undefined).every((w, i) => w.speaker === words[i].speaker), 'no list: labels as they are');

check(Array.isArray(cleanSpeakerList([{ id: 'A', name: 'Ana' }], labels)), 'whole list accepted');
check(typeof cleanSpeakerList([{ id: 'B', sameAs: 'C' }, { id: 'C', sameAs: 'B' }], labels) === 'string', 'loop refused');
check(typeof cleanSpeakerList('nope', labels) === 'string', 'not a list refused');

const ranges = findFillers(words).map((f) => [f.wordIndex, f.wordCount]);
check(ranges.some(([i]) => i === 1), 'the transcript endpoint\'s filler ranges include "um,"', ranges);

// The frontend copy must hold the same code (everything after its header comment, up to its own additions).
const strip = (s: string) => s.replace(/^\/\*\*[\s\S]*?\*\/\n/, '');
const server = strip(fs.readFileSync(path.join(__dirname, '..', 'speakerNames.ts'), 'utf8')).trim();
const client = strip(fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'frontend', 'lib', 'edit', 'speakers.ts'), 'utf8')).trimStart();
check(client.startsWith(server), 'frontend lib/edit/speakers.ts holds the same code as the server copy');

process.stdout.write(`speaker names: ${pass} passed, ${fail} failed\n`);
if (fail) process.exit(1);
