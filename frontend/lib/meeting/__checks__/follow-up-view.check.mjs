// Run: node --experimental-strip-types lib/meeting/__checks__/follow-up-view.check.mjs
// Meeting follow-ups on the page (lib/meeting/followUp.ts): the draft the editor opens with, ticking
// recipients, what blocks Send, the one line after Send, the sent line, when a reminder cannot be set
// and what the bell says, the Markdown checklist, the export paths, and the task tools shown as not
// available (never as connected).
import {
  checklistMarkdown, emptyExportLine, exportPath, reminderBlocker, reminderLabel, sendBlocker, sendLabel, sendSummary,
  sentLine, startingDraft, TASK_TOOL_NOTE, TASK_TOOLS, todayIso, toggleRecipient,
} from '../followUp.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '-', JSON.stringify(got)); } };

const fromNotes = { subject: 'Notes from Weekly sync', body: 'Hi everyone' };
ok('no saved draft: opens the one from the notes, to everyone who can get it', JSON.stringify(startingDraft(null, fromNotes, ['u2'])) === JSON.stringify({ ...fromNotes, to: ['u2'] }));
const saved = { subject: 'Edited', body: 'Mine', to: [], source: 'edited', savedAt: '2026-11-25T16:00:00Z' };
ok('a saved draft wins, recipients included', startingDraft(saved, fromNotes, ['u2']).subject === 'Edited' && startingDraft(saved, fromNotes, ['u2']).to.length === 0);
ok('toggle adds and removes', toggleRecipient(['a'], 'b').join() === 'a,b' && toggleRecipient(['a', 'b'], 'a').join() === 'b');

ok('send needs a person', sendBlocker({ subject: 's', body: 'b', to: [] }) === 'Pick at least one person');
ok('send needs a subject and a message', sendBlocker({ subject: ' ', body: 'b', to: ['a'] }) === 'Add a subject' && sendBlocker({ subject: 's', body: '\n', to: ['a'] }) === 'Write the message');
ok('ready to send', sendBlocker({ subject: 's', body: 'b', to: ['a'] }) === null);
ok('send label counts people', sendLabel(1) === 'Send to 1 person' && sendLabel(3) === 'Send to 3 people');

const summary = sendSummary([
  { userId: 'a', name: 'Sam', status: 'sent' }, { userId: 'b', name: 'Ana', status: 'sent' },
  { userId: 'c', name: 'Lee', status: 'stopped' }, { userId: 'd', name: 'Kim', status: 'failed' },
]);
ok('after send: who got it, who turned it off, who could not be reached', summary === 'Sent to Sam, Ana. Not sent to Lee: they turned off meeting emails. Could not reach Kim. Try again in a moment.', summary);
ok('not sent yet says nothing goes out on its own', sentLine(null).includes('Nothing goes out until you press Send'));
ok('sent line counts people', sentLine({ sentAt: '2026-11-25T16:04:00Z', sentTo: ['a', 'b'] }).includes('to 2 people'));

const item = { id: 'a1', text: 'Send the budget', owner: 'Sam Lee', ownerUserId: 'u2', due: '2026-12-04', done: false };
ok('reminder can be set on an open, owned, dated item', reminderBlocker(item, '2026-11-30') === null);
ok('reminder refused when done / no date / no owner / past', reminderBlocker({ ...item, done: true }, '2026-11-30')?.startsWith('Done')
  && reminderBlocker({ ...item, due: undefined }, '2026-11-30')?.includes('due date')
  && reminderBlocker({ ...item, ownerUserId: undefined }, '2026-11-30')?.includes('owner')
  && reminderBlocker(item, '2026-12-05')?.includes('passed'));
ok('bell says what it will do', reminderLabel(item, undefined) === 'Remind Sam Lee by email at 9:00 on Fri, Dec 4', reminderLabel(item, undefined));
ok('bell says it is on', reminderLabel(item, { actionId: 'a1', at: '2026-12-04T09:00:00Z' }).startsWith('Reminder on'));
ok('bell says it was sent', reminderLabel(item, { actionId: 'a1', at: 'x', sentAt: 'y' }) === 'Reminder sent to Sam Lee');
ok('today is yyyy-mm-dd', /^\d{4}-\d{2}-\d{2}$/.test(todayIso()) && todayIso(new Date(2026, 0, 5)) === '2026-01-05');

const md = checklistMarkdown('Weekly\nsync', [item, { id: 'a2', text: 'Check the\ncontract', done: true }]);
ok('checklist: heading, owner, due date, ticks, one line per item', md === '## Action items: Weekly sync\n\n- [ ] Send the budget @Sam Lee (due Fri, Dec 4)\n- [x] Check the contract\n', md);
ok('empty checklist says so', checklistMarkdown('M', []).includes('_None recorded._'));

ok('export paths', exportPath('m1', 'csv') === '/api/meetings/m1/actions/export?format=csv' && exportPath('m1', 'ics-hold').endsWith('format=ics&calendar=hold') && exportPath('m1', 'ics-todo').endsWith('calendar=todo'));
ok('empty calendar export explains due dates', emptyExportLine('ics-todo').includes('due date') && emptyExportLine('csv').includes('no action items'));
ok('task tools listed as not available yet', TASK_TOOLS.join() === 'Linear,Asana,Notion,Jira' && TASK_TOOL_NOTE === 'Not available yet');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
