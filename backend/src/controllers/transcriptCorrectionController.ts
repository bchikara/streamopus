import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Recording } from '../models/Project';
import { Transcript, type ITranscript } from '../models/Transcript';
import { logger } from '../utils/logger';
import { actionFor, canInProject } from '../services/workspaceAccess';
import { applySpeakerChange, canonicalSpeaker, cleanSpeakerList, readSpeakerChange, speakerLabels, type SpeakerEntry } from '../utils/speakerNames';
import { nameInOtherTakes, refreshNamedText } from '../services/speakerNamesEverywhere';
import { announceWords } from '../services/editRoomWords';
import { mergeWordChanges, wordUpdate, type WordNow } from '../utils/wordMerge';

/**
 * PATCH /api/recordings/:id/transcript/words: the owner corrects what
 * speech-to-text heard. A correction belongs to the take, not to one edit:
 * every edit's captions, the editor's transcript, the Library transcript and
 * its TXT/SRT downloads show it (Riverside and Descript behave the same way;
 * people expect to fix a misheard name once). "Correct all" is the same
 * call with every matching word listed.
 *
 * Body: { changes: [{ i, from, to }] }. `i` is the word's index, `from` the
 * text the editor showed, `to` the new text (1 to 60 characters, one line;
 * emoji allowed). Times never change. The first text speech-to-text gave is
 * kept in `original`; correcting back to it clears it.
 *
 * Several editors at once (collab-coediting phase 2): merged word by word
 * (utils/wordMerge.ts). A word someone else corrected since this editor
 * read it keeps theirs and comes back in `skipped`; the rest is written in
 * one update conditional on the transcript's `wordsRev`, so two requests
 * never undo each other's words. Every editor of the take hears the change
 * (`edit:words`, services/editRoomWords.ts). Answer: {words, skipped, rev}.
 */

export const MAX_CORRECTIONS = 2000;
const MAX_WORD_CHARS = 60;

interface Change { i: number; from: string; to: string }

/** The transcript's full text from its words, the way speech-to-text writes it: no space before a word that starts with a hyphen, apostrophe, closing mark or %. */
export function joinWords(words: ReadonlyArray<{ text: string }>): string {
  return words.map((w) => w.text.trim()).filter(Boolean).reduce((s, w) => (!s ? w : /^[-\u2019',.!?;:%)\]]/.test(w) ? s + w : `${s} ${w}`), '');
}

/** The changes in the body, or a reason they cannot be used. */
export function readChanges(body: unknown): Change[] | string {
  const raw = (body as { changes?: unknown } | null)?.changes;
  if (!Array.isArray(raw) || raw.length === 0) return 'Nothing to correct.';
  if (raw.length > MAX_CORRECTIONS) return `Up to ${MAX_CORRECTIONS} words at a time.`;
  const out: Change[] = [];
  for (const c of raw) {
    const v = c as { i?: unknown; from?: unknown; to?: unknown } | null;
    if (!v || !Number.isInteger(v.i) || (v.i as number) < 0 || typeof v.from !== 'string' || typeof v.to !== 'string') return 'A correction is not readable.';
    const to = v.to.replace(/\s+/g, ' ').trim();
    if (!to) return 'A word cannot be empty. Hide it from captions or cut it instead.';
    if (Array.from(to).length > MAX_WORD_CHARS) return `A word can be up to ${MAX_WORD_CHARS} characters.`;
    out.push({ i: v.i as number, from: v.from, to });
  }
  return out;
}

/** The take's transcript when the take is the caller's, else null (answered 404 the same either way). */
async function ownedTranscript(req: Request): Promise<ITranscript | null> {
  const id = req.params.id;
  const recording = mongoose.Types.ObjectId.isValid(id) ? await Recording.findById(id).select('projectId') : null;
  const owned = recording && (await canInProject(String(req.user?.userId), recording.projectId, actionFor(req)));
  return owned ? Transcript.findOne({ recordingId: recording._id }) : null;
}

const MAX_TRIES = 4;
type WordsLean = { _id: mongoose.Types.ObjectId; words: Array<{ text: string; original?: string }>; wordsRev?: number };

/** Writes the merge, retried when another correction landed between the read and the write. */
async function writeCorrections(id: mongoose.Types.ObjectId, changes: Change[]): Promise<{ words: WordNow[]; skipped: WordNow[]; rev: number; wrote: boolean } | null> {
  for (let n = 0; n < MAX_TRIES; n++) {
    const t = await Transcript.findById(id).select('words wordsRev').lean<WordsLean>();
    if (!t) return null;
    const m = mergeWordChanges(t.words, changes);
    const rev = t.wordsRev ?? 0;
    if (m.apply.length === 0) return { words: m.same, skipped: m.skipped, rev, wrote: false };
    const after = t.words.map((w) => ({ ...w }));
    for (const w of m.apply) after[w.i] = { ...after[w.i], text: w.text };
    const { $set, $unset } = wordUpdate(m.apply);
    const done = await Transcript.updateOne(
      { _id: id, wordsRev: t.wordsRev ?? null },
      { $set: { ...$set, fullText: joinWords(after), wordsRev: rev + 1 }, ...(Object.keys($unset).length ? { $unset } : {}) },
    );
    if (done.modifiedCount === 1) return { words: [...m.apply, ...m.same], skipped: m.skipped, rev: rev + 1, wrote: true };
  }
  return null;
}

export const correctTranscriptWords = async (req: Request, res: Response): Promise<void> => {
  try {
    const changes = readChanges(req.body);
    if (typeof changes === 'string') { res.status(400).json({ success: false, message: changes }); return; }
    const t = await ownedTranscript(req);
    if (!t) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    if (changes.some((c) => !t.words[c.i])) { res.status(400).json({ success: false, message: 'A correction names a word that is not there.' }); return; }
    const r = await writeCorrections(t._id as mongoose.Types.ObjectId, changes);
    if (!r) { res.status(409).json({ success: false, message: 'The transcript is changing a lot right now. Try again.' }); return; }
    res.json({ success: true, words: r.words, skipped: r.skipped, rev: r.rev });
    if (r.wrote) void announceWords(String(t.recordingId), r.rev, r.words, String(req.user?.userId));
  } catch (error) {
    logger.error('correctTranscriptWords failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save the correction' });
  }
};

/**
 * PATCH /api/recordings/:id/transcript/speakers: the owner names a speaker
 * or says two labels are the same person (utils/speakerNames.ts). Body
 * { id, name?, sameAs? }: `name` null goes back to the label, `sameAs` null
 * splits a merged label off again; { speakers: [...] } puts back a whole
 * list as it was (undo and redo). The words keep their labels (who talks
 * when and the multitrack files still match them); every screen and file
 * that shows the transcript shows the chosen name, and the stored full text
 * is rebuilt with it. A rename also names the same person in the session's
 * other takes when both were labelled from people's own tracks
 * (services/speakerNamesEverywhere.ts). Answers the full list and `alsoIn`,
 * how many other takes took the name.
 */
export const updateTranscriptSpeakers = async (req: Request, res: Response): Promise<void> => {
  try {
    const whole = (req.body as { speakers?: unknown } | null)?.speakers;
    const change = whole === undefined ? readSpeakerChange(req.body) : null;
    if (typeof change === 'string') { res.status(400).json({ success: false, message: change }); return; }
    const t = await ownedTranscript(req);
    if (!t) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const labels = new Set(speakerLabels(t.words));
    const plain = (t.speakers ?? []).map((e) => ({ id: e.id, ...(e.name ? { name: e.name } : {}), ...(e.sameAs ? { sameAs: e.sameAs } : {}) }));
    const next: SpeakerEntry[] | string = change ? applySpeakerChange(plain, labels, change) : cleanSpeakerList(whole, labels);
    if (typeof next === 'string') { res.status(400).json({ success: false, message: next }); return; }
    const previous = change ? plain.find((e) => e.id === canonicalSpeaker(plain, change.id))?.name : undefined;
    t.set('speakers', next);
    await t.save();
    await refreshNamedText(t);
    const alsoIn = change && change.name !== undefined
      ? await nameInOtherTakes(t.recordingId, canonicalSpeaker(next, change.id), change.name ? next.find((e) => e.id === canonicalSpeaker(next, change.id))?.name ?? null : null, previous)
      : 0;
    res.json({ success: true, speakers: next, alsoIn });
  } catch (error) {
    logger.error('updateTranscriptSpeakers failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save the speaker' });
  }
};
