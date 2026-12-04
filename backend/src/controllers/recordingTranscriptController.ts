import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Recording } from '../models/Project';
import { Transcript } from '../models/Transcript';
import { TranslationService } from '../services/translationService';
import { logger } from '../utils/logger';
import { SPEECH_UNAVAILABLE, translationAvailable } from '../services/speechServices';
import { configured, NotSetUpError } from '../services/aiProviders';
import { recordActivity } from '../services/activity';
import { actionFor, canInProject } from '../services/workspaceAccess';
import Marker from '../models/Marker';
import { FILLER_LANGS, findFillers } from '../utils/cleanupDetect';
import { comingSoon } from '../utils/comingSoon';

/**
 * A take's transcript over REST, for the Library session page (it replaces
 * the GraphQL read and the browser-side translate call of the old show page,
 * which only worked on a developer machine). Owner only.
 */

const LANG = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

async function ownedRecording(req: Request) {
  const id = req.params.id;
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  const recording = await Recording.findById(id).select('projectId name transcriptStatus tempRecordingId duration prep.transcript prep.transcriptNote');
  if (!recording || !(await canInProject(String(req.user?.userId), recording.projectId, actionFor(req)))) return null;
  return recording;
}

/** Filler words and stutters as [first word, word count], from the same finder as Clean up (utils/cleanupDetect.ts); English only. */
function fillerRanges(language: string | undefined, words: ReadonlyArray<{ start: number; end: number; text: string; speaker?: string }>): Array<[number, number]> {
  if (!FILLER_LANGS.test(language ?? '')) return [];
  return findFillers(words).map((f) => [f.wordIndex, f.wordCount]);
}

/** GET /api/recordings/:id/transcript: status, and the words when there is a transcript. */
export const getRecordingTranscript = async (req: Request, res: Response): Promise<void> => {
  try {
    const recording = await ownedRecording(req);
    if (!recording) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const t = await Transcript.findOne({ recordingId: recording._id }).lean();
    res.json({
      success: true,
      // An added file whose automatic transcript waits for its sound reads as queued, so screens say it is coming.
      status: t ? 'ready' : recording.prep?.transcript === 'waiting' && (recording.transcriptStatus ?? 'pending') === 'pending' ? 'queued' : recording.transcriptStatus ?? 'none',
      ...(t ? {} : { automatic: recording.prep?.transcript, ...(recording.prep?.transcriptNote ? { note: recording.prep.transcriptNote } : {}) }),
      // Whether translation runs here, so the Library shows "not set up" before anyone picks a language.
      ...(t ? { canTranslate: await translationAvailable() } : {}),
      // No transcript yet and no speech-to-text provider here: the tab shows "not set up" instead of the button.
      ...(t ? {} : { canTranscribe: configured('transcribe') }),
      ...(!t && recording.transcriptStatus === 'processing' && typeof recording.transcriptProgress === 'number' ? { progress: recording.transcriptProgress } : {}),
      transcript: t && {
        language: t.language,
        words: t.words.map((w) => ({ start: w.start, end: w.end, text: w.text, ...(w.speaker ? { speaker: w.speaker } : {}), ...(w.original ? { original: w.original } : {}) })),
        translations: t.translations.map((x) => ({ language: x.language, text: x.fullText, at: x.translatedAt })),
        speakers: (t.speakers ?? []).map((e) => ({ id: e.id, ...(e.name ? { name: e.name } : {}), ...(e.sameAs ? { sameAs: e.sameAs } : {}) })),
        fillers: fillerRanges(t.language, t.words),
      },
    });
  } catch (error) {
    logger.error('getRecordingTranscript failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the transcript' });
  }
};

/** GET /api/recordings/:id/markers: the moments marked during this take, in order (models/Marker.ts). */
export const getRecordingMarkers = async (req: Request, res: Response): Promise<void> => {
  try {
    const recording = await ownedRecording(req);
    if (!recording) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const markers = recording.tempRecordingId ? await Marker.find({ takeId: recording.tempRecordingId }).sort({ atMs: 1 }).lean() : [];
    res.json({ success: true, markers: markers.map((m) => ({ id: String(m._id), at: Math.round(m.atMs) / 1000, ...(m.label ? { label: m.label } : {}) })) });
  } catch (error) {
    logger.error('getRecordingMarkers failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the marked moments' });
  }
};

/** POST /api/recordings/:id/transcript/translations {language}: translate on the server and keep it. */
export const translateRecordingTranscript = async (req: Request, res: Response): Promise<void> => {
  try {
    const language = (req.body as { language?: unknown })?.language;
    if (typeof language !== 'string' || !LANG.test(language)) { res.status(400).json({ success: false, message: 'Pick a language' }); return; }
    const recording = await ownedRecording(req);
    if (!recording) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const t = await Transcript.findOne({ recordingId: recording._id });
    if (!t) { res.status(409).json({ success: false, message: 'Make the transcript first' }); return; }
    if (language === t.language) { res.status(400).json({ success: false, message: 'That is the language it was spoken in' }); return; }

    // The service hands back the original text when it is down; say so instead.
    if (!(await TranslationService.checkHealth())) { res.status(503).json({ success: false, code: SPEECH_UNAVAILABLE, message: comingSoon('Translation') }); return; }
    const text = await TranslationService.translateText(t.fullText, language, t.language || 'en');

    const entry = { language, fullText: text, translatedAt: new Date() };
    const at = t.translations.findIndex((x) => x.language === language);
    if (at >= 0) t.translations[at] = entry; else t.translations.push(entry);
    await t.save();
    res.json({ success: true, translation: { language, text, at: entry.translatedAt } });
  } catch (error) {
    if (error instanceof NotSetUpError) { res.status(503).json({ success: false, code: SPEECH_UNAVAILABLE, message: comingSoon('Translation') }); return; }
    logger.error('translateRecordingTranscript failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not translate the transcript' });
  }
};

/** PATCH /api/recordings/:id {name}: rename a take (Library items without a session). */
export const renameRecording = async (req: Request, res: Response): Promise<void> => {
  try {
    const raw = (req.body as { name?: unknown })?.name;
    const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    if (!name) { res.status(400).json({ success: false, message: 'Give it a name' }); return; }
    const recording = await ownedRecording(req);
    if (!recording) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    await Recording.updateOne({ _id: recording._id }, { name });
    if (recording.name !== name) void recordActivity({ actorId: String(req.user?.userId), action: 'take.renamed', target: { kind: 'take', id: recording._id, name }, where: { projectId: recording.projectId }, ...(recording.name ? { detail: `from ${recording.name}` } : {}) });
    res.json({ success: true, name });
  } catch (error) {
    logger.error('renameRecording failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not rename it' });
  }
};
