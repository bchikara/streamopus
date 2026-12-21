// Run: node --experimental-strip-types lib/agent/__checks__/ask-cue-jobs.check.mjs
// Ask Cue's phase 2 jobs in the panel (lib/agent/view.ts): the job chips, the comment triage and clean-up tasks,
// the reply group card's rows and the edits it sends (changed words, "" for one left out), step lines for the new
// tools, and the screens wired to them (inbox "Reply with Ask Cue", take "Clean up with Ask Cue", one group card,
// Approve all only for posts, no HTML from comments).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanupTask, isReplyGroup, JOB_CHIPS, COMMENT_TRIAGE_TASK, POST_TOOLS, replyEdits, replyRows, sendLabel, stepLine } from '../view.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const front = path.resolve(here, '../../..');
const read = (p) => fs.readFileSync(path.join(front, p), 'utf8');
let fail = 0;
const t = (name, got, want) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) { fail++; console.log('FAIL', name, 'got', g, 'want', w); } else console.log('ok  ', name);
};

t('job chips: posts, replies, clean up, results', JOB_CHIPS.map((j) => j.label.split(' ')[0]), ['Turn', 'Reply', 'Clean', 'What']);
t('triage task never asks to send', /approve/.test(COMMENT_TRIAGE_TASK) && !/\bsend them\b/.test(COMMENT_TRIAGE_TASK), true);
t('clean-up task names the take and edit', cleanupTask('r1', 'e1').includes('edit e1 of recording r1') && cleanupTask('r1').includes('recording r1'), true);

const approval = { id: 'a', tool: 'comments_send_replies', status: 'pending', preview: { replies: [
  { comment_id: 'c1', platform: 'youtube', account: 'Chan', author: '@sam', comment: 'What mic? <img src=x>', reply: 'An SM7B.', category: 'question' },
  { comment_id: 'c2', platform: 'instagram', author: '', comment: 'Love it', reply: 'Thank you!', category: 'praise' },
  { nope: true },
] } };
const rows = replyRows(approval);
t('rows: only real replies, platform names, a default author', rows.map((r) => [r.commentId, r.platform, r.author]), [['c1', 'YouTube', '@sam'], ['c2', 'Instagram', 'A viewer']]);
t('rows keep the comment as plain text', rows[0].comment, 'What mic? <img src=x>');
t('no change sends no edits', replyEdits(rows, {}, new Set()), {});
t('same words sends no edits', replyEdits(rows, { c1: ' An SM7B. ' }, new Set()), {});
t('changed words and one left out', replyEdits(rows, { c1: 'A Shure SM7B.' }, new Set(['c2'])), { replies: { c1: 'A Shure SM7B.', c2: '' } });
t('send label', [sendLabel(1), sendLabel(3)], ['Send 1 reply', 'Send 3 replies']);
t('group vs posts', [isReplyGroup(approval), POST_TOOLS.includes('comments_send_replies')], [true, false]);
t('new step lines', ['comments_list', 'comment_draft_reply', 'comments_send_replies', 'edit_cleanup_propose', 'edit_apply_proposals', 'export_start'].map((tool) => stepLine({ kind: 'tool', tool, ok: true }) !== 'Used a tool'), [true, true, true, true, true, true]);
t('approval step for a group', stepLine({ kind: 'approval', tool: 'comments_send_replies' }), 'Prepared replies to send: waits for your approval');

const card = read('components/tape/agent/ReplyGroupCard.tsx');
const run = read('components/tape/agent/RunView.tsx');
const panel = read('components/tape/agent/AskCuePanel.tsx');
t('group card: one send with the token and the edits', card.includes('confirmApproval(approval.id, approval.token, replyEdits('), true);
t('group card: never HTML', card.includes('dangerouslySetInnerHTML'), false);
t('run view: a group gets its own card; Approve all only for posts', run.includes('<ReplyGroupCard') && run.includes('POST_TOOLS.includes(a.tool)'), true);
t('panel shows the job chips', panel.includes('JOB_CHIPS.map'), true);
t('inbox: Reply with Ask Cue', read('components/tape/engage/CommentsView.tsx').includes('openAskCue({ task: COMMENT_TRIAGE_TASK })'), true);
t('take: Clean up with Ask Cue', read('components/tape/library/TakeEdits.tsx').includes('openAskCue({ task: cleanupTask('), true);

if (fail) { console.log(`\n${fail} failed`); process.exit(1); }
console.log('\nall passed');
