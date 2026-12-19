import { Request, Response } from 'express';
import { getLlm, LlmError, LLM_UNAVAILABLE_MESSAGE } from '../services/llm';
import { writeDraftAi } from '../services/meetingDraftsAi';
import { policyFor } from '../services/meetingPolicy';
import { POLICY_MESSAGES } from '../utils/meetingPolicy';
import { draftInputOf, recipientsOf, saveFollowUp, sendFollowUp, unknownRecipient } from '../services/meetingFollowUp';
import { notesForReader, notesOf } from '../services/meetingNotesStore';
import { REMINDER_REFUSAL_GUEST, reminderViews, setReminder } from '../services/meetingReminders';
import { actionsCsv, actionsIcs, countInIcs, exportFileName } from '../utils/meetingActionExport';
import { checkFollowUp, isDraftKind, templateDraft } from '../utils/meetingDrafts';
import { REFUSAL_TEXT } from '../utils/meetingReminderRules';
import { logger } from '../utils/logger';
import { readable } from './meetingController';

/**
 * Meeting follow-ups: the email the host reviews and sends, due-date
 * reminders, and the action items as files.
 *
 * GET  /api/meetings/:id/follow-up                 host: {followUp|null, draft, recipients, reminders, aiAvailable}
 * POST /api/meetings/:id/follow-up/draft           host: {kind: followup|decisions|agenda, with: auto|ai} -> {draft}
 * PUT  /api/meetings/:id/follow-up                 host: {subject, body, to} saves the draft (sends nothing)
 * POST /api/meetings/:id/follow-up/send            host: {subject, body, to} -> {results, followUp}
 * PUT  /api/meetings/:id/reminders/:actionId       host: {on} -> {reminders}
 * GET  /api/meetings/:id/actions/export            any reader: ?format=csv|ics&calendar=todo|hold -> {fileName, mimeType, content, count}
 */

const caller = (req: Request): string => String(req.user?.userId ?? '');

function fail(res: Response, what: string, error: unknown): void {
  logger.error(`${what} failed`, { error: (error as Error).message });
  res.status(500).json({ success: false, message: `Could not ${what.toLowerCase()}` });
}

async function hostOnly(req: Request, res: Response) {
  const found = await readable(req, res);
  if (!found) return null;
  if (!found.owner) { res.status(403).json({ success: false, message: 'Only the host can do this' }); return null; }
  return found.m;
}

export const getFollowUp = async (req: Request, res: Response): Promise<void> => {
  try {
    const m = await hostOnly(req, res);
    if (!m) return;
    const [input, recipients] = await Promise.all([draftInputOf(m), recipientsOf(m)]);
    const draft = templateDraft('followup', input);
    res.json({
      success: true, followUp: m.followUp ?? null, draft, recipients,
      defaultTo: recipients.filter((r) => r.canEmail).map((r) => r.userId),
      reminders: reminderViews(m.reminders ?? []), aiAvailable: getLlm().available && (await policyFor(m)).policy.aiWriting,
    });
  } catch (error) { fail(res, 'Load the follow-up', error); }
};

function llmFailure(res: Response, error: LlmError): void {
  if (error.code === 'unavailable') { res.status(503).json({ success: false, code: 'ai-unavailable', message: LLM_UNAVAILABLE_MESSAGE }); return; }
  if (error.code === 'limit') { res.status(402).json({ success: false, code: 'limit', message: error.message }); return; }
  logger.warn('Meeting draft AI failed', { code: error.code, error: error.message });
  res.status(502).json({ success: false, code: error.code, message: 'AI did not answer this time. The draft from the notes still stands.' });
}

export const postDraft = async (req: Request, res: Response): Promise<void> => {
  try {
    const b = (req.body ?? {}) as { kind?: unknown; with?: unknown };
    if (!isDraftKind(b.kind)) { res.status(400).json({ success: false, message: 'kind must be followup, decisions or agenda' }); return; }
    if (b.with !== 'auto' && b.with !== 'ai') { res.status(400).json({ success: false, message: "with must be 'auto' or 'ai'" }); return; }
    const m = await hostOnly(req, res);
    if (!m) return;
    if (b.with === 'ai' && !(await policyFor(m)).policy.aiWriting) { res.status(403).json({ success: false, code: 'policy', message: POLICY_MESSAGES.aiOff }); return; }
    const llm = getLlm();
    if (b.with === 'ai' && !llm.available) { res.status(503).json({ success: false, code: 'ai-unavailable', message: LLM_UNAVAILABLE_MESSAGE }); return; }
    const input = await draftInputOf(m);
    const draft = b.with === 'ai' ? await writeDraftAi(llm, caller(req), b.kind, input) : templateDraft(b.kind, input);
    res.json({ success: true, draft, source: b.with === 'ai' ? 'ai' : 'template' });
  } catch (error) {
    if (error instanceof LlmError) { llmFailure(res, error); return; }
    fail(res, 'Write the draft', error);
  }
};

async function checkedBody(req: Request, res: Response) {
  const m = await hostOnly(req, res);
  if (!m) return null;
  const body = checkFollowUp(req.body);
  if (typeof body === 'string') { res.status(400).json({ success: false, message: body }); return null; }
  const bad = unknownRecipient(body.to, await recipientsOf(m));
  if (bad) { res.status(400).json({ success: false, message: 'Recipients are picked from the people in the meeting who have an email' }); return null; }
  return { m, body };
}

export const putFollowUp = async (req: Request, res: Response): Promise<void> => {
  try {
    const got = await checkedBody(req, res);
    if (!got) return;
    const source = (req.body as { source?: unknown }).source;
    const followUp = await saveFollowUp(got.m, got.body, source === 'ai' || source === 'template' ? source : 'edited');
    res.json({ success: true, followUp });
  } catch (error) { fail(res, 'Save the follow-up', error); }
};

const RESEND_GAP_MS = 30_000;

export const postSend = async (req: Request, res: Response): Promise<void> => {
  try {
    const got = await checkedBody(req, res);
    if (!got) return;
    const { m, body } = got;
    if (!body.subject || !body.body.trim()) { res.status(400).json({ success: false, message: 'Write a subject and a message first' }); return; }
    if (!body.to.length) { res.status(400).json({ success: false, message: 'Pick at least one person' }); return; }
    const last = m.followUp?.sentAt ? new Date(m.followUp.sentAt).getTime() : 0;
    if (Date.now() - last < RESEND_GAP_MS) { res.status(409).json({ success: false, code: 'just-sent', message: 'This was sent a moment ago' }); return; }
    const out = await sendFollowUp(m, body);
    res.json({ success: true, ...out });
  } catch (error) { fail(res, 'Send the follow-up', error); }
};

export const putReminder = async (req: Request, res: Response): Promise<void> => {
  try {
    const on = (req.body as { on?: unknown } | undefined)?.on;
    if (typeof on !== 'boolean') { res.status(400).json({ success: false, message: 'on must be true or false' }); return; }
    const m = await hostOnly(req, res);
    if (!m) return;
    const r = await setReminder(m, String(req.params.actionId), on);
    if (typeof r === 'string') {
      res.status(r === 'no-item' ? 404 : 409).json({ success: false, code: r, message: r === 'guest-owner' ? REMINDER_REFUSAL_GUEST : REFUSAL_TEXT[r] });
      return;
    }
    res.json({ success: true, reminders: reminderViews(r) });
  } catch (error) { fail(res, 'Change the reminder', error); }
};

export const getActionsExport = async (req: Request, res: Response): Promise<void> => {
  try {
    const q = req.query as Record<string, unknown>;
    const format = q.format;
    const calendar = q.calendar === 'hold' ? 'hold' : 'todo';
    if (format !== 'csv' && format !== 'ics') { res.status(400).json({ success: false, message: 'format must be csv or ics' }); return; }
    const found = await readable(req, res);
    if (!found) return;
    const { m } = found;
    const { actions } = notesForReader(notesOf(m).notes, m, String(req.user?.userId ?? ''), found.crew);
    const meta = { meetingId: String(m._id), meetingName: m.name, meetingDay: new Date(m.startedAt).toISOString().slice(0, 10) };
    const fileName = exportFileName(m.name, format);
    if (format === 'csv') {
      res.json({ success: true, fileName, mimeType: 'text/csv', content: actionsCsv(actions, meta), count: actions.length });
      return;
    }
    res.json({ success: true, fileName, mimeType: 'text/calendar', content: actionsIcs(actions, calendar, meta), count: countInIcs(actions, calendar) });
  } catch (error) { fail(res, 'Export the action items', error); }
};
