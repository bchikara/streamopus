// Run: node --experimental-strip-types lib/agent/__checks__/ask-cue-view.check.mjs
// The Ask Cue panel's words and rules (lib/agent/view.ts): the clear states (not set up, read-only, out of tasks
// and why), refusals by the server's codes, ⌘K's "Ask Cue: <text>" offer, the recording-to-posts task, step lines
// in plain text, approval previews (what, where, when, which account, YouTube privacy), the edits sent, and the
// screens wired to it (app bar button and panel, ⌘K, Library row menu, take page, no HTML from the model).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  actionable, approvalView, askCueCommand, changedEdits, confirmFailLine, endLine, panelState, recordingToPostsTask,
  refusalLine, runCost, runEndLine, runHeading, stepLine, stepRows, usageLine, OUT_LINE, STATE_LINE,
} from '../view.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const front = path.resolve(here, '../../..');
const read = (p) => fs.readFileSync(path.join(front, p), 'utf8');
let fail = 0;
const t = (name, got, want) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) { fail++; console.log('FAIL', name, 'got', g, 'want', w); } else console.log('ok  ', name);
};

const usage = (o = {}) => ({ tasksAllowed: 25, tasksUsed: 3, tasksLeft: 22, dailyCap: 20, usedToday: 1, aiPoolLeftUsd: 7, estimateUsd: 0.15, enforced: true, readOnly: false, plan: 'pro', ...o });

// States.
t('loading', panelState(null).kind, 'loading');
t('no AI key = unavailable', panelState({ usage: usage(), available: false }).kind, 'unavailable');
t('not enforced = ready, no count', panelState({ usage: usage({ enforced: false, tasksLeft: 0 }), available: true }), { kind: 'ready', tasksLeft: null });
t('read-only', panelState({ usage: usage({ readOnly: true }), available: true }).kind, 'read-only');
t('tasks left', panelState({ usage: usage(), available: true }), { kind: 'ready', tasksLeft: 22 });
t('plan without tasks', panelState({ usage: usage({ tasksAllowed: 0, tasksLeft: 0 }), available: true }), { kind: 'out', why: 'plan' });
t('month used', panelState({ usage: usage({ tasksUsed: 25, tasksLeft: 0 }), available: true }), { kind: 'out', why: 'month' });
t('day used', panelState({ usage: usage({ usedToday: 20, tasksLeft: 0 }), available: true }), { kind: 'out', why: 'day' });
t('AI pool used', panelState({ usage: usage({ tasksLeft: 0 }), available: true }), { kind: 'out', why: 'ai' });
t('usage line leads with tasks left this month, no dollars', usageLine(usage(), { kind: 'ready', tasksLeft: 22 }), 'Uses 1 of your 22 tasks left this month.');
t('usage line, one task left', usageLine(usage(), { kind: 'ready', tasksLeft: 1 }), 'Uses 1 of your 1 task left this month.');
t('usage line while loading says it is checking', usageLine(null, { kind: 'loading' }), 'Checking your tasks…');
t('no usage line when not ready', usageLine(usage(), { kind: 'unavailable' }), '');

// Refusals.
t('503', refusalLine('ai-unavailable', 503, ''), STATE_LINE.unavailable);
t('409 busy', refusalLine('busy', 409, '').startsWith('Ask Cue is already working'), true);
t('402 codes', ['read-only', 'plan-feature', 'agent-limit', 'agent-daily', 'ai-limit'].map((c) => refusalLine(c, 402, 'x')), [STATE_LINE['read-only'], OUT_LINE.plan, OUT_LINE.month, OUT_LINE.day, OUT_LINE.ai]);
t('offline', refusalLine(undefined, 0, 'Network error').startsWith('Cue could not be reached'), true);

// ⌘K.
t('nothing typed', askCueCommand('  ', 0), null);
t('one matched word is not a request', askCueCommand('library', 1), null);
t('no match offers Ask Cue', askCueCommand('clip it', 0)?.label, 'Ask Cue: clip it');
t('a request offers it even with matches', askCueCommand('make clips from Episode 12', 3)?.label, 'Ask Cue: make clips from Episode 12');
t('long text is shortened in the label', askCueCommand('a '.repeat(60), 0)?.label.length <= 80, true);

// The first job.
t('recording task', recordingToPostsTask('  Episode   12 '), 'Find the best 5 clips in "Episode 12", draft posts for my connected accounts, and schedule one a day starting tomorrow.');
t('nameless recording', recordingToPostsTask(''), 'Find the best 5 clips in "my latest recording", draft posts for my connected accounts, and schedule one a day starting tomorrow.');

// Steps, ends, history.
t('tool step', stepLine({ at: '', kind: 'tool', tool: 'clips_find', ok: true }), 'Looked for the best clips');
t('failed tool step', stepLine({ at: '', kind: 'tool', tool: 'accounts_list', ok: false }), 'Checked your connected accounts (did not work)');
t('unknown tool', stepLine({ at: '', kind: 'tool', tool: 'x_y' }), 'Used a tool');
t('approval step', stepLine({ at: '', kind: 'approval', tool: 'posts_schedule' }), 'Prepared a post to schedule: waits for your approval');
t('text step is the text', stepLine({ at: '', kind: 'text', text: ' <b>hi</b> ' }), '<b>hi</b>');
t('stopped before any work: not counted', endLine('stopped', undefined, false), 'Stopped before it did anything, so it was not counted as a task.');
t('stopped after work: counted, and says why', endLine('stopped', undefined, true), 'Stopped – counted as a task because it already did work. Nothing it prepared can be approved now.');
t('timeout after work: counted', endLine('timeout', undefined, true).includes('counted as a task because it already did work'), true);
t('failed before work: not counted', endLine('failed', undefined, false).includes('not counted'), true);
t('interrupted', endLine('failed', 'interrupted').startsWith('Cue restarted'), true);
t('cost in tasks', [runCost({ status: 'done', counted: true }), runCost({ status: 'failed', counted: false }), runCost({ status: 'running', counted: false })], ['1 task', 'Not counted', 'Working']);

// Approvals.
const ap = (o = {}) => ({ id: 'c1', tool: 'posts_schedule', summary: 's', status: 'pending', expiresAt: '', token: 'tk', preview: { platform: 'youtube', account_id: 'a1', clip_id: 'k', when: 'at', scheduled_at: '2026-12-21T15:00:00.000Z', fields: { title: 'Hello', description: 'World', privacy: 'private', tags: [] } }, ...o });
const accounts = [{ id: 'a1', name: 'My channel', handle: '@me' }];
const v = approvalView(ap(), accounts, () => 'Mon 3 PM');
t('what', v.what, 'Schedule a post on YouTube');
t('where', v.account, 'My channel (@me)');
t('when', v.when, 'Mon 3 PM');
t('privacy', v.privacy, 'private');
t('fields in order', v.fields.map((f) => f.key), ['title', 'description']);
t('editable while pending', v.editable, true);
t('queue', approvalView(ap({ preview: { ...ap().preview, when: 'queue', scheduled_at: null } }), accounts, () => '').when, 'At your next free posting time');
t('gone account', approvalView(ap({ preview: { ...ap().preview, account_id: 'zz' } }), accounts, () => '').account, 'An account that is no longer connected');
t('no privacy off YouTube', approvalView(ap({ preview: { platform: 'tiktok', account_id: 'a1', when: 'queue', fields: { caption: 'c', privacy: '' } } }), accounts, () => '').privacy, null);
t('publisher draft not editable', approvalView(ap({ tool: 'publisher_approve_draft' }), accounts, () => '').editable, false);
t('only changed edits are sent', changedEdits(v, { title: 'Hello', description: 'New', privacy: 'unlisted' }), { description: 'New', privacy: 'unlisted' });
t('no edits', changedEdits(v, {}), {});
t('actionable = pending with a token', actionable([ap(), ap({ id: 'c2', token: undefined }), ap({ id: 'c3', status: 'done' })]).map((a) => a.id), ['c1']);
t('502 is safe to retry', confirmFailLine(502, '').startsWith('It did not go through yet'), true);
t('410 ran out', confirmFailLine(410, '').startsWith('This approval ran out'), true);

// The result screen (owner report 2026-12-20): answer once, honest heading, retried failures folded.
const tool = (name, ok) => ({ at: '', kind: 'tool', tool: name, ok });
const txt = (text) => ({ at: '', kind: 'text', text });
const failedRun = { status: 'done', reason: undefined, counted: true, drafts: [], approvals: [], finalText: 'I hit an error on Cue’s side.',
  steps: [txt('Let me look at the drafts.'), tool('publisher_drafts_list', false), tool('publisher_drafts_list', false), tool('accounts_list', false), txt('I hit an error on Cue’s side.')] };
const rows = stepRows(failedRun);
t('final words not repeated in the steps once over', rows.filter((r) => r.line === failedRun.finalText).length, 0);
t('earlier words stay', rows[0].line, 'Let me look at the drafts.');
t('identical failed retries fold into one line ×2', rows.map((r) => [r.line, r.times]), [['Let me look at the drafts.', 1], ['Looked at the Publisher’s drafts (did not work)', 2], ['Checked your connected accounts (did not work)', 1]]);
t('while running the latest words stay in the list', stepRows({ ...failedRun, status: 'running' }).some((r) => r.line === failedRun.finalText), true);
t('a last text step that is not the answer stays, as plain text', stepRows({ ...failedRun, finalText: 'I drafted two posts.', steps: [txt('Looking at <script>x</script> your recordings.'), tool('clips_find', true)] }).map((r) => r.line), ['Looking at <script>x</script> your recordings.', 'Looked for the best clips']);
t('a long answer cut in its step is still dropped', stepRows({ ...failedRun, finalText: 'A'.repeat(1200), steps: [txt('A'.repeat(1000))] }).length, 0);
t('successful repeats are not folded', stepRows({ ...failedRun, finalText: '', steps: [tool('clips_list', true), tool('clips_list', true)] }).length, 2);
t('failed tools, nothing prepared: honest heading', runHeading(failedRun), 'Couldn’t finish');
t('failed tools, nothing prepared: no "Nothing leaves Cue" line', runEndLine(failedRun).includes('Nothing leaves Cue'), false);
const waitingRun = { ...failedRun, approvals: [ap()] };
t('approvals waiting: Done and the approve line', [runHeading(waitingRun), runEndLine(waitingRun)], ['Done', 'Done. Nothing leaves Cue until you approve it.']);
const plainDone = { ...failedRun, steps: [tool('analytics_summary', true)] };
t('done with nothing to approve: just Done', [runHeading(plainDone), runEndLine(plainDone)], ['Done', 'Done.']);
t('other ends keep their own words', runEndLine({ ...failedRun, status: 'stopped', counted: false }), endLine('stopped', undefined, false));

// Wiring.
const panel = read('components/tape/agent/AskCuePanel.tsx');
const run = read('components/tape/agent/RunView.tsx');
const card = read('components/tape/agent/ApprovalCard.tsx');
const bar = read('components/tape/app/AppBar.tsx');
t('app bar has the button and the panel', bar.includes('<AskCueButton />') && bar.includes('<AskCuePanel />'), true);
t('⌘K offers Ask Cue', read('components/tape/home/CommandK.tsx').includes('askCueCommand(q, found.length)'), true);
t('Library row menu and take page', read('components/tape/tools/QuickActions.tsx').includes('recordingToPostsTask(recording.name)') && read('components/tape/library/SessionPage.tsx').includes('recordingToPostsTask(item.name)'), true);
t('progress is announced', run.includes('aria-live="polite"') && run.includes('role="status"'), true);
t('Stop while running', run.includes('data-testid="ask-cue-stop"'), true);
t('result screen uses the honest heading, end line and folded steps', run.includes('runHeading(run)') && run.includes('runEndLine(run)') && run.includes('stepRows(run)'), true);
t('never HTML from the model', [panel, run, card, read('components/tape/agent/RunHistory.tsx'), read('components/tape/agent/ApproveAll.tsx')].every((s) => !s.includes('dangerouslySetInnerHTML')), true);
t('Approve sends the token', card.includes('confirmApproval(approval.id, approval.token'), true);
t('panel is not modal (the page stays usable)', /<Sheet [^>]*\bmodal\b/.test(panel), false);

if (fail) { console.log(`\n${fail} failed`); process.exit(1); }
console.log('\nall passed');
