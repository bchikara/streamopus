// Standalone check for meeting follow-ups (utils/meetingDrafts.ts, utils/meetingReminderRules.ts,
// utils/meetingActionExport.ts, services/meetingDraftsAi.ts with a fake model, and the meeting
// unsubscribe in services/email/).
//
//   run (from backend/):  npx tsx src/utils/__checks__/meeting-followups.check.ts
//
// Asserts: the follow-up draft has the recap, decisions and each owner's items (unowned last);
// decision log and agenda read from the notes; an edited follow-up refuses bad recipients and long
// text; reminders go at 9:00 on the due day in the meeting's zone (DST included), are refused for
// done / undated / unowned / past items, and move or drop when the item changes; the CSV and the
// calendar files (VTODO and all-day holds, stable UIDs, folded lines) hold the right items; the AI
// draft uses only the notes and falls back to the template on empty fields; an 'unsubscribed'
// suppression stops only meeting mail; the meeting unsubscribe token round-trips.

import { agendaDraft, byOwner, checkFollowUp, decisionLogDraft, followUpDraft, NO_OWNER, type DraftInput } from '../meetingDrafts';
import { canRemind, reconcileReminders, reminderAt, reminderJobId, type StoredReminder } from '../meetingReminderRules';
import { actionsCsv, actionsIcs, countInIcs, exportFileName } from '../meetingActionExport';
import type { ActionItem } from '../meetingNotes';
import { draftPrompt, writeDraftAi } from '../../services/meetingDraftsAi';
import type { LlmClient } from '../../services/llm';
import { blocks } from '../../services/email/suppression';
import { readUnsubscribeToken, unsubscribeToken } from '../../services/email/unsubscribeToken';

let failed = 0;
const t = (name: string, ok: boolean, got?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${ok || got === undefined ? '' : ` -> ${JSON.stringify(got)}`}\n`);
};

const actions: ActionItem[] = [
  { id: 'a1', text: 'Send the budget', owner: 'Sam Lee', ownerUserId: '665000000000000000000002', due: '2026-12-04', done: false },
  { id: 'a2', text: 'Check the contract', done: false },
  { id: 'a3', text: 'Book the venue', owner: 'Riya', ownerUserId: '665000000000000000000001', due: '2026-12-01', done: true },
  { id: 'a4', text: 'Draft the post', owner: 'Sam Lee', ownerUserId: '665000000000000000000002', done: false },
];
const input: DraftInput = {
  meetingName: 'Weekly sync', dayLabel: 'Wednesday, November 25', host: 'Riya',
  summary: 'Budget and launch.', decisions: [{ id: 'd1', text: 'Launch in January.' }], actions,
  dueLabel: (d) => (d === '2026-12-04' ? 'Fri, Dec 4' : d),
};

// Drafts.
const f = followUpDraft(input);
t('follow-up subject names the meeting', f.subject === 'Notes from Weekly sync', f.subject);
t('follow-up has summary, decisions and action items', f.body.includes('Summary\nBudget and launch.') && f.body.includes('Decisions\n- Launch in January.') && f.body.includes('Action items'), f.body);
t('items grouped under owner with due date', f.body.includes('Sam Lee\n- Send the budget (due Fri, Dec 4)\n- Draft the post'), f.body);
t('unowned group comes last', byOwner(actions)[byOwner(actions).length - 1]?.owner === NO_OWNER);
t('done items say so', f.body.includes('Book the venue (due 2026-12-01) (done)'), f.body);
t('signed by the host', f.body.trim().endsWith('Riya'));
t('no action items says so', followUpDraft({ ...input, actions: [] }).body.includes('No action items came out of this one.'));
const log = decisionLogDraft(input);
t('decision log is one paragraph with follow-ups', !log.body.includes('\n') && log.body.includes('decided: launch in January') && log.body.includes('Sam Lee will send the budget by Fri, Dec 4'), log.body);
t('agenda checks in on open items only', agendaDraft(input).body.includes('Check in on open items') && !agendaDraft(input).body.includes('Book the venue'), agendaDraft(input).body);

// Edited follow-up.
const ok = checkFollowUp({ subject: 'Hi\nthere', body: 'a\r\nb', to: ['665000000000000000000002', '665000000000000000000002'] });
t('edited follow-up: subject on one line, CRLF kept as LF, recipients unique', typeof ok !== 'string' && ok.subject === 'Hi there' && ok.body === 'a\nb' && ok.to.length === 1, ok);
t('refuses a recipient that is not a user id', typeof checkFollowUp({ subject: 's', body: 'b', to: ['sam@x.com'] }) === 'string');
t('refuses a long subject', typeof checkFollowUp({ subject: 'x'.repeat(151), body: '', to: [] }) === 'string');
t('refuses a non-object', typeof checkFollowUp('hi') === 'string');

// Reminder time.
t('9:00 New York in winter is 14:00 UTC', reminderAt('2026-12-04', 'America/New_York').toISOString() === '2026-12-04T14:00:00.000Z', reminderAt('2026-12-04', 'America/New_York'));
t('9:00 New York in summer is 13:00 UTC', reminderAt('2026-07-01', 'America/New_York').toISOString() === '2026-07-01T13:00:00.000Z');
t('9:00 London on the spring-forward day', reminderAt('2026-03-29', 'Europe/London').toISOString() === '2026-03-29T08:00:00.000Z', reminderAt('2026-03-29', 'Europe/London'));
t('9:00 Kolkata', reminderAt('2026-12-04', 'Asia/Kolkata').toISOString() === '2026-12-04T03:30:00.000Z');
t('unknown zone reads as UTC', reminderAt('2026-12-04', 'Not/AZone').toISOString() === '2026-12-04T09:00:00.000Z');
const NOW = Date.parse('2026-11-30T12:00:00Z');
t('can remind an open, owned, dated item', typeof canRemind(actions[0], 'UTC', NOW) !== 'string');
t('refuses done / no date / no owner / gone', canRemind(actions[2], 'UTC', NOW) === 'done' && canRemind(actions[3], 'UTC', NOW) === 'no-due'
  && canRemind({ ...actions[1], due: '2026-12-04' }, 'UTC', NOW) === 'no-owner' && canRemind(undefined, 'UTC', NOW) === 'no-item');
t('refuses a morning already past', canRemind({ ...actions[0], due: '2026-11-30' }, 'UTC', NOW) === 'past');
t('job id is stable per meeting, item and time', reminderJobId('m1', { actionId: 'a1', at: new Date(0) }) === 'mtg-rem-m1-a1-0');

// Reconcile.
const r1: StoredReminder = { actionId: 'a1', ownerUserId: '665000000000000000000002', due: '2026-12-04', at: reminderAt('2026-12-04', 'UTC') };
t('unchanged item keeps its reminder', reconcileReminders(actions, [r1], 'UTC', NOW).keep.length === 1);
const moved = reconcileReminders([{ ...actions[0], due: '2026-12-07' }], [r1], 'UTC', NOW);
t('moved date drops and re-adds at the new day', moved.drop.length === 1 && moved.add[0]?.due === '2026-12-07' && moved.add[0].at.toISOString() === '2026-12-07T09:00:00.000Z', moved);
t('ticked done drops it', reconcileReminders([{ ...actions[0], done: true }], [r1], 'UTC', NOW).drop.length === 1 && reconcileReminders([{ ...actions[0], done: true }], [r1], 'UTC', NOW).add.length === 0);
t('new owner drops it (not re-added for someone else)', reconcileReminders([{ ...actions[0], ownerUserId: '665000000000000000000003' }], [r1], 'UTC', NOW).add.length === 0);
t('deleted item drops it', reconcileReminders([], [r1], 'UTC', NOW).drop.length === 1);

// Exports.
const meta = { meetingId: 'm1', meetingName: 'Weekly sync, Q4', meetingDay: '2026-11-25' };
const csv = actionsCsv(actions, meta);
t('CSV has a header and one row per item', csv.split('\r\n').filter(Boolean).length === 5 || csv.split('\n').filter(Boolean).length === 5, csv);
t('CSV quotes the comma in the meeting name', csv.includes('"Weekly sync, Q4"'), csv);
const todo = actionsIcs(actions, 'todo', meta, 0);
t('VTODO for dated items, done ones COMPLETED', (todo.match(/BEGIN:VTODO/g) ?? []).length === 2 && todo.includes('STATUS:COMPLETED') && todo.includes('DUE;VALUE=DATE:20261204'), todo);
const hold = actionsIcs(actions, 'hold', meta, 0);
t('holds: all-day events for open dated items only', (hold.match(/BEGIN:VEVENT/g) ?? []).length === 1 && hold.includes('DTSTART;VALUE=DATE:20261204') && hold.includes('DTEND;VALUE=DATE:20261205'), hold);
t('stable UIDs, CRLF lines, comma escaped', hold.includes('UID:m1-a1-hold@cue') && hold.includes('\r\n') && hold.includes('Weekly sync\\, Q4'));
t('counts match the files', countInIcs(actions, 'todo') === 2 && countInIcs(actions, 'hold') === 1);
t('file name is safe', exportFileName('Weekly sync / Q4!', 'ics') === 'weekly-sync-q4-action-items.ics', exportFileName('Weekly sync / Q4!', 'ics'));

// AI draft with a fake model.
const fake = (value: { subject: string; body: string }): LlmClient & { prompts: string[] } => {
  const prompts: string[] = [];
  return {
    available: true, prompts,
    generateJson: async <T>(call: { user: string }) => { prompts.push(call.user); return { value: value as unknown as T, model: 'fake', inputTokens: 1, outputTokens: 1 }; },
  } as unknown as LlmClient & { prompts: string[] };
};
void (async () => {
  const llm = fake({ subject: 'Recap\nWeekly', body: 'Hi all' });
  const d = await writeDraftAi(llm, 'u1', 'followup', input);
  t('AI subject kept on one line', d.subject === 'Recap Weekly' && d.body === 'Hi all', d);
  t('AI prompt carries the notes, grouped by owner', llm.prompts[0]?.includes('Sam Lee:\n- Send the budget (due Fri, Dec 4)') && llm.prompts[0].includes('Launch in January.'), llm.prompts[0]);
  t('AI prompt never has transcript lines', !draftPrompt('followup', input).includes('<transcript>'));
  const empty = await writeDraftAi(fake({ subject: ' ', body: ' ' }), 'u1', 'agenda', input);
  t('empty AI fields fall back to the template', empty.subject.startsWith('Agenda:') && empty.body.includes('Check in'), empty);

  // Unsubscribe.
  t('unsubscribed stops meeting mail only', blocks({ reason: 'unsubscribed', kinds: ['meeting_followup', 'meeting_reminder'] }, false, 'meeting_reminder')
    && !blocks({ reason: 'unsubscribed', kinds: ['meeting_followup'] }, false, 'notify_comment_mention')
    && !blocks({ reason: 'unsubscribed', kinds: ['meeting_followup'] }, true, 'meeting_followup'));
  const tok = readUnsubscribeToken('s3cret', unsubscribeToken('s3cret', { t: 'meeting', email: 'Sam@Cue.Example' }));
  t('meeting token round-trips, address lowercased', tok?.t === 'meeting' && tok.email === 'sam@cue.example', tok);
  t('meeting token refuses another secret', readUnsubscribeToken('other', unsubscribeToken('s3cret', { t: 'meeting', email: 'a@b.co' })) === null);

  process.stdout.write(`\n${failed ? `${failed} failed` : 'all passed'}\n`);
  process.exit(failed ? 1 : 0);
})();
