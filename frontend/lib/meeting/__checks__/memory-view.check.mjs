// Run: node --experimental-strip-types lib/meeting/__checks__/memory-view.check.mjs
// Meeting memory on screen (lib/meeting/memory.ts): the filters (open items, decisions, people,
// everything) and the search, grouping by person with rows about nobody last, where a row came
// from, the brief's first sentence and its open items both ways, the line under a meeting, and
// the text check for a note.
import {
  briefOpen, filterMemory, groupByPerson, headline, memoryTextProblem, originLine, rememberLine,
} from '../memory.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '-', JSON.stringify(got)); } };

const sam = { userId: 's', name: 'Sam Lee' };
const ana = { userId: 'a', name: 'Ana Ruiz' };
const base = { source: 'auto', updatedAt: '2026-11-20T00:00:00Z', meetingName: 'Weekly sync', meetingAt: '2026-11-20T15:00:00Z' };
const items = [
  { ...base, id: '1', kind: 'commitment', text: 'Send the deck', about: [sam], owner: 'Sam Lee', done: false },
  { ...base, id: '2', kind: 'commitment', text: 'Book the venue', about: [sam], done: true },
  { ...base, id: '3', kind: 'decision', text: 'Launch in January', about: [sam, ana] },
  { ...base, id: '4', kind: 'person', text: 'Sam said: "I\'m out next week"', about: [sam], source: 'edited' },
  { id: '5', kind: 'note', text: 'Bring snacks', about: [], source: 'manual', updatedAt: '2026-11-21T00:00:00Z' },
  { ...base, id: '6', kind: 'summary', text: 'Pricing and launch', about: [ana], source: 'ai' },
];

ok('open items: only open action items', filterMemory(items, 'open').map((i) => i.id).join() === '1');
ok('decisions', filterMemory(items, 'decisions').map((i) => i.id).join() === '3');
ok('people: facts and notes', filterMemory(items, 'people').map((i) => i.id).join() === '4,5');
ok('everything', filterMemory(items, 'all').length === 6);
ok('search by person and meeting', filterMemory(items, 'all', 'ana').map((i) => i.id).join() === '3,6' && filterMemory(items, 'all', 'weekly').length === 5);

const groups = groupByPerson(items);
ok('grouped: Sam first (most rows), other notes last', groups[0].name === 'Sam Lee' && groups[groups.length - 1].name === 'Other notes', groups.map((g) => g.name));
ok('grouped: a decision about two people is under both', groups.find((g) => g.name === 'Ana Ruiz').items.some((i) => i.id === '3') && groups[0].items.some((i) => i.id === '3'));

ok('origin: meeting and day', originLine(items[0]) === 'Weekly sync, Nov 20');
ok('origin: edited and AI marked', originLine(items[3]).endsWith('· edited') && originLine(items[5]).endsWith('· written by AI'));
ok('origin: a note by hand', originLine(items[4]) === 'Written by you');

const last = { meetingId: 'M2', meetingName: 'Weekly sync', meetingAt: '2026-11-20T15:00:00Z', summary: 'Pricing and launch.', decisions: [{ id: 'd', text: 'Launch in January.' }] };
const brief = {
  people: [{ userId: 's', name: 'Sam Lee', last, theyOwe: [{ id: 'o1', text: 'Send the deck' }], youOwe: [{ id: 'o2', text: 'Book the venue' }], facts: [] }],
  series: { last, open: [{ id: 'o1', text: 'Send the deck', owner: 'Sam Lee' }, { id: 'o3', text: 'Draft the FAQ', owner: 'Ana Ruiz' }] },
};
ok('headline: last time with Sam, what you agreed', headline(brief) === 'Last time with Sam (Weekly sync, Nov 20) you agreed: Launch in January.', headline(brief));
const noDecision = { ...brief, people: [{ ...brief.people[0], last: { ...last, decisions: [] } }] };
ok('headline: falls back to the gist', headline(noDecision) === 'Last time with Sam (Weekly sync, Nov 20): Pricing and launch.', headline(noDecision));
ok('headline: series only', headline({ people: [], series: brief.series }) === 'Last time (Weekly sync, Nov 20) you agreed: Launch in January.');
ok('headline: nothing', headline({ people: [], series: null }) === '');
const open = briefOpen(brief);
ok('open: both ways, once each, with who', open.map((i) => `${i.who}:${i.id}`).join() === 'Sam:o1,You:o2,Ana:o3', open);

ok('line: off', rememberLine({ enabled: false, remembered: true, count: 3 }).startsWith('Memory is off'));
ok('line: not remembered', rememberLine({ enabled: true, remembered: false, count: 0 }) === 'Not in your memory.');
ok('line: counts, private', rememberLine({ enabled: true, remembered: true, count: 1 }) === 'In your memory: 1 thing from this meeting. Only you see them.');
ok('line: live meeting', rememberLine({ enabled: true, remembered: true, count: 0 }).startsWith('In your memory once the meeting ends'));

ok('note text: required, capped', memoryTextProblem('  ') !== null && memoryTextProblem('x'.repeat(601)) !== null && memoryTextProblem('ok') === null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
