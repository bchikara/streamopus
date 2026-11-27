// Run: node --experimental-strip-types lib/meeting/__checks__/meeting-notes-md.check.mjs
// Meeting notes on the page (lib/meeting/notes.ts): Markdown export with owners, due dates and
// ticks; moment links; opening at a line by id or time; ids the server accepts; empty items dropped.
import { notesFileName, cleanForSave, dueLabel, lineAt, momentHref, newItemId, notesMarkdown, replaceItem, sourceLine } from '../notes.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '-', JSON.stringify(got)); } };

const notes = {
  summary: 'Budget and launch.',
  decisions: [{ id: 'd1', text: 'Launch in January', startMs: 65_000 }],
  actions: [
    { id: 'a1', text: 'Send the budget', owner: 'Sam Lee', due: '2026-11-27', done: true },
    { id: 'a2', text: 'Check the\ncontract', done: false },
  ],
};
const md = notesMarkdown('Weekly sync', new Date('2026-11-25T15:00:00Z'), ['Riya', 'Sam Lee'], notes);
ok('title heading', md.startsWith('# Weekly sync\n'), md);
ok('people line', md.includes('Riya, Sam Lee'), md);
ok('summary section', md.includes('## Summary\n\nBudget and launch.'), md);
ok('decision with its time', md.includes('- Launch in January (1:05)'), md);
ok('ticked action with owner and due', md.includes('- [x] **Sam Lee** Send the budget (due Fri, Nov 27)'), md);
ok('open action, line breaks flattened', md.includes('- [ ] Check the contract'), md);
const empty = notesMarkdown('X', new Date(), [], { summary: '', decisions: [], actions: [] });
ok('empty sections say so', empty.includes('_No summary._') && (empty.match(/_None recorded\._/g) ?? []).length === 2, empty);

ok('due label is the calendar day', dueLabel('2026-12-04') === 'Fri, Dec 4', dueLabel('2026-12-04'));
ok('moment link', momentHref('m1', 12_345.6, 'l7') === '/dashboard/library/meeting/m1?t=12346&line=l7', momentHref('m1', 12_345.6, 'l7'));
ok('moment link without a time', momentHref('m1', undefined) === '/dashboard/library/meeting/m1');

const lines = [{ id: 'a', startMs: 0 }, { id: 'b', startMs: 10_000 }, { id: 'c', startMs: 20_000 }];
ok('line by id', lineAt(lines, 0, 'c')?.id === 'c');
ok('line by time', lineAt(lines, 15_000, null)?.id === 'b');
ok('unknown id falls back to time', lineAt(lines, 25_000, 'zz')?.id === 'c');
ok('no target: none', lineAt(lines, null, null) === null);

const id = newItemId('a');
ok('new ids are server-safe', /^[A-Za-z0-9_-]+$/.test(id) && id !== newItemId('a'), id);
ok('replace one item', replaceItem(notes.actions, 'a2', { done: true })[1].done === true && notes.actions[1].done === false);
ok('empty items dropped on save', cleanForSave({ summary: '', decisions: [{ id: 'd', text: ' ' }], actions: [] }).decisions.length === 0);
ok('notes file name', notesFileName('Q4: plan/review') === 'Q4 plan review - Notes.md', notesFileName('Q4: plan/review'));
ok('source line', /AI/.test(sourceLine({ source: 'ai' }, true)) && /as it stands/.test(sourceLine({ source: 'auto' }, false)));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
