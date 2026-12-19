// Standalone check for the polls and Q&A export (utils/interactCsv.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/interact-csv.check.ts
//
// Asserts: RFC 4180 quoting (commas, quotes, line breaks), formula injection defused, BOM and CRLF, anonymous
// askers stay anonymous, poll rows per answer / per word, and quiz right-answer rows.

import { csvCell, pollsCsv, questionsCsv, toCsv } from '../interactCsv';
import type { Poll } from '../polls';
import type { Question } from '../questions';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

t('plain text untouched', csvCell('hello') === 'hello');
t('comma quoted', csvCell('a,b') === '"a,b"');
t('quotes doubled', csvCell('say "hi"') === '"say ""hi"""');
t('line breaks quoted', csvCell('a\nb') === '"a\nb"' && csvCell('a\r\nb') === '"a\r\nb"');
t('formula = defused', csvCell('=HYPERLINK("x")') === '"\'=HYPERLINK(""x"")"');
t('formula + - @ defused', csvCell('+1') === "'+1" && csvCell('-2') === "'-2" && csvCell('@cmd') === "'@cmd");
t('tab and CR at the start defused', csvCell('\tx') === "'\tx" && csvCell('\rx') === '"\'\rx"');
t('numbers stay numbers', csvCell(-5) === '-5' && csvCell(0) === '0');
t('empty for null and undefined', csvCell(null) === '' && csvCell(undefined) === '');
const doc = toCsv([['a', 'b'], ['c,d', 'e']]);
t('BOM and CRLF rows', doc === '﻿a,b\r\n"c,d",e\r\n');

const q = (id: string, extra: Partial<Question>): Question => ({ id, text: id, authorId: 'u', name: 'Ana', anonymous: false, at: 0, upvoters: [], status: 'approved', answered: false, answeredAt: null, ...extra });
const qs = questionsCsv([q('First, "quoted"', { upvoters: ['a', 'b'] }), q('=1+1', { anonymous: true, name: '' }), q('Done', { answered: true, answeredAt: 1000 })], null);
const lines = qs.replace('﻿', '').trim().split('\r\n');
t('questions: header and three rows', lines.length === 4 && lines[0].startsWith('Question,Asked by'));
t('questions: quoted question first by votes', lines[1].startsWith('"First, ""quoted""",Ana,'));
t('questions: anonymous row says Anonymous', lines[2].includes(',Anonymous,') && lines[2].startsWith("'=1+1"));
t('questions: answered row has yes and a time', lines[3].includes(',yes,1970-01-01T00:00:01.000Z'));

const poll = (extra: Partial<Poll>): Poll => ({ id: 'p', kind: 'single', question: 'Q', options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }], quiz: false, correct: [], showResults: true, status: 'closed', createdAt: 0, openedAt: 0, closedAt: 1, votes: { u1: ['a'], u2: ['a'], u3: ['b'] }, ...extra });
const ps = pollsCsv([poll({}), poll({ id: 'w', kind: 'words', options: [], question: 'Word', votes: { u1: ['pizza'], u2: ['pizza', 'tacos'] } }), poll({ id: 'z', question: 'Quiz', quiz: true, correct: ['b'] })], { u3: 'Ben' }).replace('﻿', '').trim().split('\r\n');
t('polls: a row per answer with votes and percent', ps[1] === 'Q,single,closed,3,Yes,2,67,' && ps[2] === 'Q,single,closed,3,No,1,33,');
t('polls: a row per word', ps[3] === 'Word,words,closed,2,pizza,2,,' && ps[4] === 'Word,words,closed,2,tacos,1,,');
t('polls: quiz marks the right answer', ps[5].endsWith(',Yes,2,67,no') && ps[6].endsWith(',No,1,33,yes'));
t('polls: quiz lists who got it right', ps[7] === 'Quiz,single,closed,3,Answered right,1,,Ben');

process.stdout.write(`\n${failed ? `${failed} FAILED` : 'ALL PASS'}\n`);
process.exit(failed ? 1 : 0);
