import mongoose from 'mongoose';
import { Edit, Project } from '../models/Project';
import { NOT_TRASHED } from '../utils/trashRules';
import { logger } from '../utils/logger';
import type { WordNow } from '../utils/wordMerge';
import { displayName, editRoomName } from './editRoom';
import { socketRef } from './socketRef';

/**
 * Live transcript fixes (tracker collab-coediting, phase 2): after a word
 * correction is stored, every editor with an edit of that take open (its own
 * take, or an edit that plays it as an added source) gets the corrected
 * words at once (`edit:words`), with who made them and the transcript's
 * correction number `rev`. An editor that sees a number skipped reads the
 * words again (it missed one). Words are the take's, so this never carries
 * anything a member of the edit's room could not read anyway.
 */

export interface WordsNotice { editId: string; recordingId: string; rev: number; words: WordNow[]; by: { id: string; name: string } }

const MAX_EDITS = 50;
type Row = { _id: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId };

export async function announceWords(recordingId: string, rev: number, words: WordNow[], byId: string): Promise<void> {
  const io = socketRef();
  if (!io || words.length === 0) return;
  try {
    const edits = await Edit.find({ $or: [{ recordingId }, { 'timeline.sources.id': recordingId }], ...NOT_TRASHED })
      .select('_id projectId').limit(MAX_EDITS).lean<Row[]>();
    if (edits.length === 0) return;
    const by = { id: byId, name: await displayName(byId) };
    const projects = await Project.find({ _id: { $in: [...new Set(edits.map((e) => String(e.projectId)))] } }).select('workspaceId userId').lean<Array<{ _id: mongoose.Types.ObjectId; workspaceId?: unknown; userId?: unknown }>>();
    const home = new Map(projects.map((p) => [String(p._id), p]));
    for (const e of edits) {
      const project = home.get(String(e.projectId));
      if (!project) continue;
      const notice: WordsNotice = { editId: String(e._id), recordingId, rev, words, by };
      io.to(editRoomName(project, String(e._id))).emit('edit:words', notice);
    }
  } catch (error) {
    logger.warn('announceWords failed', { recordingId, error: (error as Error).message });
  }
}
