import mongoose from 'mongoose';
import { Edit } from '../../models/Project';
import { EditAssistRun } from '../../models/EditAssistRun';
import { PENDING_HOLD_MS } from '../llm';
import { ownedRecording, type OwnedRecording } from '../editSource';
import { sanitizeForTake, sourceIdsOf } from '../editSources';
import { keepVersion } from '../editVersions';
import { announceSave, changedParts } from '../editRoom';
import { saveChapters } from '../chapterService';
import { recordActivity } from '../activity';
import { editFor } from '../workspaceAccess';
import { docHashOf } from '../../utils/docHash';
import { editedDuration, type EditDoc } from '../../utils/editSchema';
import { cutRanges } from '../../utils/cutRanges';
import { applyCuts, type CutProposal } from '../../utils/editAssist/cutSource';
import { pickIds } from '../../utils/editAssist/proposals';
import { AssistError, markApplied } from './run';

/**
 * Applying "Ask the editor" proposals on the server, for Ask Cue's
 * edit_apply_proposals (agent-job-episode-cleanup). The person's editor
 * applies proposals in the browser and saves the whole document; an agent
 * never does that (no whole-document PUT): it names proposals of a stored run
 * (the same contract markApplied keeps), and this file applies exactly those.
 * - Cuts: the edit's document as stored now, cut by the same rule as the
 *   editor (utils/editAssist/cutSource.ts), checked again for the take
 *   (sanitizeForTake) and written only if nobody saved in between (rev);
 *   one retry on a race. The document as it was is kept first as a version
 *   ("Before Ask Cue clean up"), so Versions > Restore undoes it. Everyone
 *   with the edit open hears of the save (announceSave) and merges.
 * - Chapters: saved on the take (the chapter list the Library shows).
 * - Clip proposals are not applied here (clips are made by clip tools).
 */

type Id = mongoose.Types.ObjectId;
interface EditRow { _id: Id; projectId: Id; recordingId: Id; userId?: Id; name: string; timeline: unknown; rev?: number }

export const UNDO_VERSION_NAME = 'Before Ask Cue clean up';

export interface ApplyResult {
  applied: string[]; skipped: string[]; secondsRemoved: number; chapters: number;
  versionId: string | null; rev: number;
}

const docOf = (e: EditRow): EditDoc => ({ ...(e.timeline as EditDoc), people: (e.timeline as EditDoc).people ?? {} });

/** Writes the cut document when the stored one is still `rev`. Null on a race. */
async function writeCuts(edit: EditRow, recording: OwnedRecording, cuts: CutProposal[], userId: string): Promise<{ applied: string[]; seconds: number; versionId: string | null; rev: number } | null> {
  const before = docOf(edit);
  const made = applyCuts(before, cuts);
  if (!made) return { applied: [], seconds: 0, versionId: null, rev: edit.rev ?? 1 };
  const clean = await sanitizeForTake(made.doc, recording, { userId, keep: sourceIdsOf(edit.timeline) });
  if (!clean.ok) throw new AssistError(409, 'doc', clean.message);
  const kept = await keepVersion(edit, userId, before, UNDO_VERSION_NAME, true);
  const timeline = clean.doc;
  const saved = await Edit.findOneAndUpdate(
    { _id: edit._id, rev: edit.rev ?? 1 },
    { $set: { timeline, docHash: docHashOf({ ...timeline, people: timeline.people ?? {} }), duration: editedDuration(timeline), lastSave: '' }, $inc: { rev: 1 } },
    { new: true },
  ).lean<EditRow>();
  if (!saved) return null;
  const parts = changedParts(before as unknown as Record<string, unknown>, docOf(saved) as unknown as Record<string, unknown>);
  void announceSave(edit, { editId: String(edit._id), rev: saved.rev ?? 1, parts, renamed: false, byId: userId, ...cutRanges(before.clips, docOf(saved).clips) });
  void recordActivity({ actorId: userId, action: 'edit.saved', target: { kind: 'edit', id: edit._id, name: edit.name }, where: { projectId: edit.projectId }, detail: 'Ask Cue clean up' });
  return { applied: made.applied, seconds: made.seconds, versionId: kept.id, rev: saved.rev ?? 1 };
}

async function loadEdit(userId: string, editId: string): Promise<{ edit: EditRow; recording: OwnedRecording }> {
  const edit = await editFor<EditRow>(editId, userId, 'edit', 'name recordingId userId timeline rev');
  const recording = edit ? await ownedRecording(String(edit.recordingId), userId) : null;
  if (!edit || !recording) throw new AssistError(404, 'not-found', 'Not found');
  return { edit, recording };
}

/** POST /api/edits/:id/assist/:runId/apply {ids}: applies these proposals of the caller's own run of this edit. */
export async function applyProposals(userId: string, editId: string, runId: unknown, rawIds: unknown): Promise<ApplyResult> {
  if (typeof runId !== 'string' || !mongoose.Types.ObjectId.isValid(runId)) throw new AssistError(404, 'not-found', 'Not found');
  let { edit, recording } = await loadEdit(userId, editId);
  const run = await EditAssistRun.findOne({ _id: runId, userId, editId: edit._id, createdAt: { $gte: new Date(Date.now() - PENDING_HOLD_MS) } });
  if (!run) throw new AssistError(404, 'not-found', 'Those suggestions have expired. Ask again.');
  const ids = pickIds(rawIds, run.proposals);
  if (!ids) throw new AssistError(400, 'ids', 'Those are not suggestions of this request.');
  const chosen = run.proposals.filter((p) => ids.includes(String(p.id)));
  const cuts = chosen.filter((p) => p.kind === 'cut').map((p) => ({ id: String(p.id), ranges: (p.ranges as CutProposal['ranges']) ?? [] }));
  let wrote = cuts.length ? await writeCuts(edit, recording, cuts, userId) : { applied: [], seconds: 0, versionId: null, rev: edit.rev ?? 1 };
  if (!wrote) {
    ({ edit, recording } = await loadEdit(userId, editId));
    wrote = await writeCuts(edit, recording, cuts, userId);
    if (!wrote) throw new AssistError(409, 'conflict', 'Someone is saving this edit right now. Try again in a moment.');
  }
  const applied = [...wrote.applied];
  let chapters = 0;
  const chapterProposal = chosen.find((p) => p.kind === 'chapters');
  if (chapterProposal) {
    const saved = await saveChapters(recording, userId, chapterProposal.chapters);
    if (!saved.ok) throw new AssistError(400, 'chapters', saved.message);
    chapters = Array.isArray(chapterProposal.chapters) ? chapterProposal.chapters.length : 0;
    applied.push(String(chapterProposal.id));
  }
  if (applied.length) await markApplied(userId, String(edit._id), runId, applied);
  return { applied, skipped: ids.filter((id) => !applied.includes(id)), secondsRemoved: wrote.seconds, chapters, versionId: wrote.versionId, rev: wrote.rev };
}
