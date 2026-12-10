import mongoose from 'mongoose';
import { Recording } from '../models/Project';
import { Transcript, type ITranscript } from '../models/Transcript';
import { applySpeakerChange, canonicalSpeaker, namedWords, speakerLabels, type SpeakerEntry } from '../utils/speakerNames';
import { turnsText } from './transcriptMerge';
import { logger } from '../utils/logger';

/**
 * A speaker named once is named everywhere (tracker ai-diarization):
 * - in this take, every screen and file already reads names through
 *   `namedWords`; the stored full text (read by titles and descriptions,
 *   writing drafts, translation, the public API and exports) is rebuilt with
 *   the names here, so nothing shows the old label;
 * - in the other takes of the same session, when both takes were labelled
 *   from people's own tracks (the label is that person, not "Speaker 2",
 *   which a provider numbers afresh per file), the same label gets the same
 *   name, unless the owner already gave it a different one there.
 */

type Id = mongoose.Types.ObjectId;
type Plain = Array<{ id: string; name?: string; sameAs?: string }>;

const plainOf = (t: Pick<ITranscript, 'speakers'>): Plain => (t.speakers ?? []).map((e) => ({ id: e.id, ...(e.name ? { name: e.name } : {}), ...(e.sameAs ? { sameAs: e.sameAs } : {}) }));

/** The full text with the chosen names, for a transcript whose words carry speakers; null when they carry none. */
export function namedFullText(t: Pick<ITranscript, 'words' | 'speakers'>): string | null {
  // Plain words: spreading a stored word (a Mongoose subdocument) would lose its fields.
  const words = (t.words ?? []).map((w) => ({ start: w.start, end: w.end, text: w.text, ...(w.speaker ? { speaker: w.speaker } : {}) }));
  if (!speakerLabels(words).length) return null;
  return turnsText(namedWords(words, plainOf(t)));
}

/** Rebuilds the stored full text (transcript and the take's copy) after a speaker change. */
export async function refreshNamedText(t: ITranscript): Promise<void> {
  const text = namedFullText(t);
  if (text === null || text === t.fullText) return;
  t.set('fullText', text);
  await t.save();
  await Recording.updateOne({ _id: t.recordingId, 'transcript.fullText': { $exists: true } }, { $set: { 'transcript.fullText': text } });
}

/**
 * Gives `label` the name `name` in the session's other track-labelled takes.
 * A take where the owner chose another name for that person (not `previous`,
 * the name this take had) keeps it. Answers how many takes changed.
 */
export async function nameInOtherTakes(take: unknown, label: string, name: string | null, previous?: string): Promise<number> {
  const recordingId: Id = new mongoose.Types.ObjectId(String(take));
  const rec = await Recording.findById(recordingId).select('projectId sessionId').lean<{ projectId?: Id; sessionId?: Id }>();
  if (!rec?.sessionId || !rec.projectId) return 0;
  const self = await Transcript.findOne({ recordingId }).select('speakerSource').lean<{ speakerSource?: string }>();
  if (self?.speakerSource !== 'tracks') return 0;
  const others = await Recording.find({ _id: { $ne: recordingId }, projectId: rec.projectId, sessionId: rec.sessionId }).select('_id').lean<Array<{ _id: Id }>>();
  let changed = 0;
  for (const o of others) {
    const t = await Transcript.findOne({ recordingId: o._id, speakerSource: 'tracks' });
    if (!t) continue;
    const labels = new Set(speakerLabels(t.words ?? []));
    if (!labels.has(label)) continue;
    const list = plainOf(t);
    const root = canonicalSpeaker(list, label);
    const had = list.find((e) => e.id === root)?.name;
    if (had && had !== previous && had !== name) continue;
    if ((had ?? null) === (name || null)) continue;
    const next: SpeakerEntry[] | string = applySpeakerChange(list, labels, { id: label, name });
    if (typeof next === 'string') continue;
    t.set('speakers', next);
    await t.save();
    await refreshNamedText(t);
    changed++;
  }
  if (changed) logger.info('Speaker name applied to other takes of the session', { recordingId: String(recordingId), takes: changed });
  return changed;
}
