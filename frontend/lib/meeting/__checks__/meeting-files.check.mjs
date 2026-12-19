// Run: node --experimental-strip-types lib/meeting/__checks__/meeting-files.check.mjs
// The meeting transcript as read and downloaded (lib/meeting/files.ts): live lines merge once and in
// order, turns group by speaker, search, TXT and SRT.
import { clock, fileName, groupTurns, mergeLines, searchLines, toSrt, toTxt } from '../files.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '-', JSON.stringify(got)); } };

const L = (id, userId, name, startMs, endMs, text) => ({ id, userId, name, startMs, endMs, text });
const a = L('a', 'u1', 'Riya', 0, 4000, 'Morning everyone.');
const b = L('b', 'u1', 'Riya', 4500, 7000, 'Let us start with the launch.');
const c = L('c', 'u2', 'Sam', 7200, 9000, 'The café build is ready.');
const d = L('d', 'u1', 'Riya', 9500, 11_000, 'Great, ship it.');

const merged = mergeLines(mergeLines([a, c], [b]), [b, d]);
ok('live lines merge once each', merged.length === 4, merged.map((l) => l.id));
ok('live lines sort by time', merged.map((l) => l.id).join('') === 'abcd', merged.map((l) => l.id));
ok('nothing new keeps the same list', mergeLines(merged, [a]) === merged);

const turns = groupTurns(merged);
ok('turns group a speaker in a row', turns.length === 3 && turns[0].lines.length === 2 && turns[1].name === 'Sam', turns.map((t) => t.name));
ok('a long silence starts a new turn', groupTurns([a, L('z', 'u1', 'Riya', 60_000, 61_000, 'Back.')]).length === 2);

ok('clock under an hour', clock(65_000) === '1:05');
ok('clock over an hour', clock(3_723_000) === '1:02:03');

ok('search matches every word, any case', searchLines(merged, 'SHIP great').map((l) => l.id).join() === 'd');
ok('search ignores accents', searchLines(merged, 'cafe').map((l) => l.id).join() === 'c');
ok('search finds a speaker by name', searchLines(merged, 'sam').length === 1);
ok('empty search shows everything', searchLines(merged, '  ').length === 4);

const txt = toTxt('Weekly sync', merged);
ok('txt has the title and a paragraph per turn', txt.startsWith('Weekly sync\n\nRiya  0:00\nMorning everyone. Let us start with the launch.\n\nSam  0:07'), txt);

const srt = toSrt(merged);
ok('srt numbers cues and names the speaker', srt.startsWith('1\n00:00:00,000 --> 00:00:04,000\nRiya: Morning everyone.\n'), srt.slice(0, 80));
ok('srt has a cue per line', (srt.match(/-->/g) ?? []).length === 4);
ok('srt never ends a cue before it starts', toSrt([L('x', 'u', 'A', 1000, 1000, 'Hi')]).includes('00:00:01,000 --> 00:00:01,500'));

ok('file name is safe', fileName('Q4: plan / review', 'srt') === 'Q4 plan review - Transcript.srt', fileName('Q4: plan / review', 'srt'));
ok('no name: Meeting', fileName('  ', 'txt') === 'Meeting - Transcript.txt');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
