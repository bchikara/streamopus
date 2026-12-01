// Run: node --experimental-strip-types lib/meeting/__checks__/agent-actions-view.check.mjs
// Connected tools and the meeting agent's proposals as the app shows them (lib/connectors/tools.ts):
// each tool's phase and line (never "connected" when it is not; not set up and not available yet
// said plainly), the export menu's task tools, open vs done proposals, button words, the count line,
// the line after coming back from a tool's sign-in, audit log lines, and result links limited to https.
import {
  approveLabel, autopilotHint, countLine, disconnectLine, emptyTargets, groupTargets, logLine, phaseOf, returnLine, safeLink, splitProposals, taskMenu, titleField, toolLine,
} from '../../connectors/tools.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '-', JSON.stringify(got)); } };

const tool = (id, state, connection = null) => ({ tool: id, name: { linear: 'Linear', slack: 'Slack', jira: 'Jira', asana: 'Asana', notion: 'Notion', 'google-calendar': 'Google Calendar' }[id], does: 'Does it.', targetLabel: 'Team', state, connection });
const conn = (over = {}) => ({ accountName: 'Riya (Acme)', status: 'connected', autopilot: false, connectedAt: '2026-11-30T10:00:00Z', target: { id: 't1', name: 'Engineering' }, ...over });

ok('phases', [
  phaseOf(tool('jira', 'not-built')), phaseOf(tool('linear', 'not-set-up')), phaseOf(tool('linear', 'ready')),
  phaseOf(tool('linear', 'ready', conn())), phaseOf(tool('linear', 'ready', conn({ status: 'reconnect' }))),
].join() === 'not-built,not-set-up,connect,connected,reconnect');
ok('not set up wins over a stored connection (keys removed later)', phaseOf(tool('linear', 'not-set-up', conn())) === 'not-set-up');
ok('connected line names the account and target', toolLine(tool('linear', 'ready', conn())) === 'Connected as Riya (Acme) · Team: Engineering', toolLine(tool('linear', 'ready', conn())));
ok('not set up line', toolLine(tool('slack', 'not-set-up')) === 'Slack is not set up on this server yet.');
ok('reconnect line carries the reason', toolLine(tool('slack', 'ready', conn({ status: 'reconnect', lastError: 'Slack no longer takes posts' }))) === 'Slack no longer takes posts');

const menu = taskMenu([tool('linear', 'ready', conn()), tool('jira', 'not-built'), tool('asana', 'not-built'), tool('notion', 'not-built'), tool('slack', 'ready')]);
ok('export menu: Linear first and reviewable, others not available, Slack not a task tool', menu.map((m) => `${m.name}:${m.act}:${m.note}`).join() === 'Linear:review:Review below,Jira:none:Not available yet,Asana:none:Not available yet,Notion:none:Not available yet', menu);
ok('export menu: Linear without keys is not set up, never connectable', taskMenu([tool('linear', 'not-set-up')])[0].act === 'none' && taskMenu([tool('linear', 'not-set-up')])[0].note === 'Not set up');
ok('export menu: Linear set up but not connected offers Connect', taskMenu([tool('linear', 'ready')])[0].act === 'connect');

const p = (key, kind, state) => ({ key, kind, tool: 'linear', title: key, detail: '', state, editable: true });
const ps = [p('a', 'task', 'ready'), p('b', 'task', 'done'), p('c', 'recap', 'failed'), p('d', 'task', 'skipped'), p('e', 'followup', 'ready')];
const split = splitProposals(ps);
ok('open first, done apart', split.open.map((x) => x.key).join() === 'a,c,d,e' && split.finished.map((x) => x.key).join() === 'b');
ok('button words', [approveLabel(ps[0]), approveLabel(ps[2]), approveLabel({ kind: 'recap', state: 'ready' }), approveLabel(ps[4])].join() === 'Create,Try again,Post,Send');
ok('count line', countLine(ps) === '2 to review · 1 done' && countLine([]) === 'Nothing to do from this meeting yet.' && countLine([p('x', 'task', 'skipped')]) === 'Nothing waiting.', countLine(ps));

const names = { linear: 'Linear', slack: 'Slack' };
ok('return: connected', returnLine({ tool: 'slack', connected: '1', name: 'Acme', error: null }, names)?.text === 'Connected Slack as Acme.');
ok('return: error shown as is', returnLine({ tool: 'linear', connected: null, name: null, error: 'That connect link ran out. Try connecting again.' }, names)?.ok === false);
ok('return: unknown tool or nothing says nothing', returnLine({ tool: 'evil', connected: '1', name: 'x', error: null }, names) === null && returnLine({ tool: null, connected: null, name: null, error: null }, names) === null);

ok('log line', logLine({ at: '2026-11-30T10:00:00Z', tool: 'linear', event: 'done', detail: 'ENG-7' }, names) === 'Done · Linear · ENG-7');
ok('links: https only', safeLink('https://linear.app/x/ENG-7') === 'https://linear.app/x/ENG-7' && safeLink('javascript:alert(1)') === null && safeLink('/x') === null && safeLink('') === null);

// Jira, Asana, Notion, Google Calendar.
const menu2 = taskMenu([tool('linear', 'ready'), tool('jira', 'ready', conn()), tool('asana', 'not-set-up'), tool('notion', 'ready'), tool('google-calendar', 'ready', conn())]);
ok('export menu: every connected tool, set-up ones connectable, others not set up', menu2.map((m) => `${m.tool}:${m.act}`).join() === 'linear:connect,jira:review,asana:none,notion:connect,google-calendar:review', menu2);
ok('picker groups by site or workspace, in order', JSON.stringify(groupTargets([{ id: 'a', name: 'A', group: 'Acme' }, { id: 'b', name: 'B', group: 'Beta' }, { id: 'c', name: 'C', group: 'Acme' }]).map((g) => [g.group, g.items.map((x) => x.id).join('')])) === '[["Acme","ac"],["Beta","b"]]');
ok('notion empty picker says to share pages with Cue', emptyTargets({ tool: 'notion', name: 'Notion', targetLabel: 'Page' }).includes('Reconnect Notion'));
ok('calendar has no autopilot; Notion adds the recap', autopilotHint({ tool: 'google-calendar' }) === null && autopilotHint({ tool: 'asana', canAutopilot: false }) === null && autopilotHint({ tool: 'notion', canAutopilot: true }).includes('add the recap'));
ok('jira disconnect says where to remove Cue; others revoke', disconnectLine({ tool: 'jira', name: 'Jira', revokes: false }).includes('Connected apps') && disconnectLine({ tool: 'asana', name: 'Asana', revokes: true }).includes('forget its access'));
ok('button words: Notion add, calendar add to calendar', approveLabel({ kind: 'recap', state: 'ready', tool: 'notion' }) === 'Add' && approveLabel({ kind: 'event', state: 'ready', tool: 'google-calendar' }) === 'Add to calendar');
ok('titles: tasks and events editable before approve, recaps never', titleField({ kind: 'event', editable: true, state: 'ready' }) === 'Event title' && titleField({ kind: 'task', editable: true, state: 'failed' }) === 'Issue title' && titleField({ kind: 'recap', editable: false, state: 'ready' }) === null && titleField({ kind: 'task', editable: true, state: 'done' }) === null);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
