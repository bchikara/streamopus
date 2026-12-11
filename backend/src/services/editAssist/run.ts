import mongoose from 'mongoose';
import { Transcript, type ITranscriptWord } from '../../models/Transcript';
import { EditAssistRun, APPLIED_KEEP_MS, RUN_KEEP_MS } from '../../models/EditAssistRun';
import { sourceDuration, type OwnedRecording } from '../editSource';
import { countPending, LlmError, openPendingKeys, PENDING_HOLD_MS, releaseStalePending } from '../llm';
import { logger } from '../../utils/logger';
import { comingSoon } from '../../utils/comingSoon';
import { cleanPrompt, parseCommand, type AssistCommand } from '../../utils/editAssist/command';
import { pickIds, quoteOf, validateProposals, type Proposal, type RawProposal } from '../../utils/editAssist/proposals';
import { aiPlan } from './ai';
import { assistLlm } from './devModel';
import { rulesAnswer, type AssistTake } from './rules';

/**
 * "Ask the editor" end to end (gap-ai-edit-assistant). A request becomes
 * proposals, never edits: the commands rules understand are answered by the
 * editor's own finders (rules.ts); anything else goes to the language model
 * when one is set up (ai.ts) and is honestly "coming soon" when not. Every
 * proposal passes validateProposals against the transcript, and the run is
 * stored so applying can only name proposals that were really made. AI usage
 * is held under the run (LlmUsage.pending): while held it counts towards the
 * plan's monthly cap, so asking without applying is never free; applying
 * counts it for good; one not applied within PENDING_HOLD_MS (a day) is
 * refunded by the server on time alone. At most MAX_OPEN_AI_RUNS held at once.
 */

export class AssistError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export type Shown = Proposal & { quote: string };
export interface AssistReply {
  runId: string | null; source: 'rules' | 'ai' | 'none'; command: AssistCommand['kind'];
  proposals: Shown[]; dropped: number; note?: string;
}

export const COMING_SOON = `Cue can do these now: tighten, remove filler words or silences, cut the first or last minutes, make a clip about a topic, add chapters. ${comingSoon('Asking for any other edit')}`;

async function takeOf(userId: string, recording: OwnedRecording): Promise<AssistTake> {
  const t = await Transcript.findOne({ recordingId: recording._id }).select('words duration').lean<{ words?: ITranscriptWord[]; duration?: number }>();
  const words = t?.words ?? [];
  if (!words.length) throw new AssistError(409, 'no-transcript', 'Make the transcript first. The assistant works from the words.');
  const duration = Math.max(await sourceDuration(recording), t?.duration ?? 0, words[words.length - 1].end);
  return { userId, recording, words, duration };
}

/** Unapplied AI answers one person may hold at once (each counts against the plan until applied or refunded). */
export const MAX_OPEN_AI_RUNS = 10;

const aiWhy = (e: LlmError): string => (e.code === 'limit' ? e.message : 'The AI did not answer this time. Try again in a minute.');

/** The proposals for an open request from the model, plus any tightening it asked for. */
async function fromAi(take: AssistTake, prompt: string, runId: string): Promise<{ raw: RawProposal[]; dropped: number }> {
  await releaseStalePending(take.userId);
  if (await openPendingKeys(take.userId) >= MAX_OPEN_AI_RUNS) {
    throw new AssistError(429, 'too-many-open', 'Apply or skip some earlier suggestions first: you have many waiting. They stop waiting after a day.');
  }
  const plan = await aiPlan(assistLlm(take.userId), take.userId, prompt, take.words, runId);
  const { fillers, silences } = plan.tighten;
  const extra = fillers || silences ? (await rulesAnswer(take, fillers && silences ? { kind: 'tighten' } : fillers ? { kind: 'fillers' } : { kind: 'silences' })).proposals : [];
  return { raw: [...plan.proposals, ...extra], dropped: plan.dropped };
}

async function proposalsFor(take: AssistTake, prompt: string, command: AssistCommand, runId: string): Promise<{ source: AssistReply['source']; raw: RawProposal[]; dropped: number; note?: string }> {
  if (command.kind !== 'other') {
    const r = await rulesAnswer(take, command);
    return { source: 'rules', raw: r.proposals, dropped: 0, note: r.note };
  }
  if (!assistLlm(take.userId).available) return { source: 'none', raw: [], dropped: 0, note: COMING_SOON };
  try {
    return { source: 'ai', ...(await fromAi(take, prompt, runId)) };
  } catch (error) {
    if (!(error instanceof LlmError)) throw error;
    logger.warn('Edit assistant: AI not used', { code: error.code });
    throw new AssistError(error.code === 'limit' ? 402 : 502, error.code === 'limit' ? 'limit' : 'ai-failed', aiWhy(error));
  }
}

function emptyNote(source: AssistReply['source'], dropped: number): string {
  if (dropped) return `The AI's ${dropped === 1 ? 'suggestion pointed' : 'suggestions pointed'} outside this take, so ${dropped === 1 ? 'it was' : 'they were'} left out. Try asking another way.`;
  return source === 'ai' ? 'The AI found nothing to change for that request.' : 'Nothing to suggest for that request.';
}

/** POST /api/edits/:id/assist: proposals for one request. Nothing in the edit changes. */
export async function askAssist(userId: string, edit: { _id: mongoose.Types.ObjectId; name?: string }, recording: OwnedRecording, rawPrompt: unknown): Promise<AssistReply> {
  const prompt = cleanPrompt(rawPrompt);
  if (!prompt) throw new AssistError(400, 'prompt', 'Type what you would like changed.');
  const take = await takeOf(userId, recording);
  const command = parseCommand(prompt);
  const runId = new mongoose.Types.ObjectId();
  const got = await proposalsFor(take, prompt, command, String(runId));
  const checked = validateProposals(got.raw, { duration: take.duration, words: take.words });
  const dropped = got.dropped + checked.dropped;
  const proposals: Shown[] = checked.kept.map((p) => ({
    ...p, quote: p.kind === 'cut' ? quoteOf(p.ranges, take.words) : p.kind === 'clip' ? quoteOf([{ start: p.start, end: p.end }], take.words) : '',
  }));
  const note = got.note ?? (proposals.length ? (dropped ? `${dropped} ${dropped === 1 ? 'suggestion was' : 'suggestions were'} left out: outside the take or overlapping another.` : undefined) : emptyNote(got.source, dropped));
  if (proposals.length) {
    await EditAssistRun.create({
      _id: runId, userId, editId: edit._id, recordingId: recording._id, projectId: recording.projectId, editName: edit.name ?? '',
      prompt, source: got.source === 'ai' ? 'ai' : 'rules', proposals, dropped, expiresAt: new Date(Date.now() + RUN_KEEP_MS),
    });
  }
  logger.info('Edit assistant', { editId: String(edit._id), command: command.kind, source: got.source, proposals: proposals.length, dropped });
  return { runId: proposals.length ? String(runId) : null, source: got.source, command: command.kind, proposals, dropped, ...(note ? { note } : {}) };
}

/**
 * POST /api/edits/:id/assist/:runId/applied {ids}: the person applied these
 * proposals in the editor. Logged for the AI activity log; an AI run's held
 * usage is counted for good on the first apply. Only the asker's own run of
 * this edit, within its hold window, only its own proposal ids.
 */
export async function markApplied(userId: string, editId: string, runId: unknown, rawIds: unknown): Promise<{ applied: number; counted: number }> {
  if (typeof runId !== 'string' || !mongoose.Types.ObjectId.isValid(runId)) throw new AssistError(404, 'not-found', 'Not found');
  const run = await EditAssistRun.findOne({ _id: runId, userId, editId, createdAt: { $gte: new Date(Date.now() - PENDING_HOLD_MS) } });
  if (!run) throw new AssistError(404, 'not-found', 'Those suggestions have expired. Ask again.');
  const ids = pickIds(rawIds, run.proposals);
  if (!ids) throw new AssistError(400, 'ids', 'Those are not suggestions of this request.');
  const done = new Set(run.applied.map((a) => a.id));
  const now = new Date();
  const fresh = run.proposals.filter((p) => ids.includes(String(p.id)) && !done.has(String(p.id)))
    .map((p) => ({ id: String(p.id), kind: String(p.kind), title: String(p.title), at: now }));
  if (fresh.length) {
    await EditAssistRun.updateOne({ _id: run._id }, { $push: { applied: { $each: fresh } }, $set: { appliedAt: now, expiresAt: new Date(now.getTime() + APPLIED_KEEP_MS) } });
  }
  const counted = run.source === 'ai' && fresh.length ? await countPending(userId, String(run._id)) : 0;
  return { applied: fresh.length, counted };
}
