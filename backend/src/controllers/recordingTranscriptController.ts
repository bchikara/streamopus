import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Recording } from '../models/Project';
import { Transcript, type ITranslation, type ITranslationLine } from '../models/Transcript';
import { currentLanguageMenu } from '../services/languages';
import { canonicalLanguage } from '../utils/languages/catalog';
import { offers } from '../utils/languages/menu';
import { cleanLineText, fullTextOf, linesOfWords, translateLines } from '../utils/languages/timedLines';
import { TranslationService } from '../services/translationService';
import { logger } from '../utils/logger';
import { SPEECH_UNAVAILABLE, translationAvailable } from '../services/speechServices';
import { configured, NotSetUpError } from '../services/aiProviders';
import { recordActivity } from '../services/activity';
import { actionFor, canInProject } from '../services/workspaceAccess';
import Marker from '../models/Marker';
import { markerFilterOf } from '../services/markerScope';
import { FILLER_LANGS, findFillers } from '../utils/cleanupDetect';
import { comingSoon } from '../utils/comingSoon';

/**
 * A take's transcript over REST, for the Library session page (it replaces
 * the GraphQL read and the browser-side translate call of the old show page,
 * which only worked on a developer machine). Owner only.
 */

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
      // A transcript being written again (a new spoken language) reads as processing, with the old one still shown.
      status: t ? (recording.transcriptStatus === 'queued' || recording.transcriptStatus === 'processing' ? recording.transcriptStatus : 'ready') : recording.prep?.transcript === 'waiting' && (recording.transcriptStatus ?? 'pending') === 'pending' ? 'queued' : recording.transcriptStatus ?? 'none',
      ...(t ? {} : { automatic: recording.prep?.transcript, ...(recording.prep?.transcriptNote ? { note: recording.prep.transcriptNote } : {}) }),
      // Whether translation runs here, so the Library shows "not set up" before anyone picks a language.
      ...(t ? { canTranslate: await translationAvailable() } : {}),
      // No transcript yet and no speech-to-text provider here: the tab shows "not set up" instead of the button.
      ...(t ? {} : { canTranscribe: configured('transcribe') }),
      ...(!t && recording.transcriptStatus === 'processing' && typeof recording.transcriptProgress === 'number' ? { progress: recording.transcriptProgress } : {}),
      transcript: t && {
        language: t.language,
        languageSource: t.languageSource ?? 'detected',
        words: t.words.map((w) => ({ start: w.start, end: w.end, text: w.text, ...(w.speaker ? { speaker: w.speaker } : {}), ...(w.original ? { original: w.original } : {}) })),
        translations: t.translations.map((x) => ({ language: x.language, text: x.fullText, at: x.translatedAt, ...(x.lines?.length ? { lines: x.lines.map(lineView) } : {}) })),
        speakers: (t.speakers ?? []).map((e) => ({ id: e.id, ...(e.name ? { name: e.name } : {}), ...(e.sameAs ? { sameAs: e.sameAs } : {}) })),
        fillers: fillerRanges(t.language, t.words),
        // Corrections so far (collab-coediting): an editor that sees a later one skip a number reads the words again.
        wordsRev: t.wordsRev ?? 0,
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
    // This take's own marks only (services/markerScope.ts), never every mark under its take id.
    const filter = await markerFilterOf(recording._id);
    const markers = filter ? await Marker.find(filter).sort({ atMs: 1 }).lean() : [];
    res.json({ success: true, markers: markers.map((m) => ({ id: String(m._id), at: Math.round(m.atMs) / 1000, ...(m.label ? { label: m.label } : {}) })) });
  } catch (error) {
    logger.error('getRecordingMarkers failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the marked moments' });
  }
};

const lineView = (l: ITranslationLine) => ({ start: l.start, end: l.end, source: l.source, text: l.text, ...(l.speaker ? { speaker: l.speaker } : {}), ...(l.edited ? { edited: true } : {}) });

/**
 * POST /api/recordings/:id/transcript/translations {language}: translate on the server line by line
 * (timed, utils/languages/timedLines.ts) and keep it. Only a language this server's translator offers.
 */
export const translateRecordingTranscript = async (req: Request, res: Response): Promise<void> => {
  try {
    const language = canonicalLanguage((req.body as { language?: unknown })?.language);
    if (!language) { res.status(400).json({ success: false, message: 'Pick a language' }); return; }
    const recording = await ownedRecording(req);
    if (!recording) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const t = await Transcript.findOne({ recordingId: recording._id });
    if (!t) { res.status(409).json({ success: false, message: 'Make the transcript first' }); return; }
    if (language === t.language) { res.status(400).json({ success: false, message: 'That is the language it was spoken in' }); return; }

    // The service hands back the original text when it is down; say so instead.
    if (!(await TranslationService.checkHealth())) { res.status(503).json({ success: false, code: SPEECH_UNAVAILABLE, message: comingSoon('Translation') }); return; }
    if (!offers((await currentLanguageMenu()).translate.languages, language)) { res.status(400).json({ success: false, code: 'language', message: 'Translation into that language is not available here' }); return; }
    const source = t.language || 'en';
    const lines = linesOfWords(t.words, source);
    const texts = await translateLines(lines.map((l) => l.source), (text) => TranslationService.translateText(text, language, source));
    const timed: ITranslationLine[] = lines.map((l, i) => ({ ...l, text: texts[i] ?? '' }));
    const entry: ITranslation = { language, fullText: fullTextOf(timed, language), translatedAt: new Date(), lines: timed };
    const at = t.translations.findIndex((x) => x.language === language);
    if (at >= 0) t.translations[at] = entry; else t.translations.push(entry);
    await t.save();
    res.json({ success: true, translation: { language, text: entry.fullText, at: entry.translatedAt, lines: timed.map(lineView) } });
  } catch (error) {
    if (error instanceof NotSetUpError) { res.status(503).json({ success: false, code: SPEECH_UNAVAILABLE, message: comingSoon('Translation') }); return; }
    logger.error('translateRecordingTranscript failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not translate the transcript' });
  }
};

/**
 * PATCH /api/recordings/:id/transcript/translations/:language/lines/:index {text}: the owner's fix to one
 * translated line (dub review: fix the words before a voice reads them). Editors of the show only.
 */
export const editTranslationLine = async (req: Request, res: Response): Promise<void> => {
  try {
    const language = canonicalLanguage(req.params.language);
    const index = Number(req.params.index);
    const text = cleanLineText((req.body as { text?: unknown } | undefined)?.text);
    if (!language || !Number.isInteger(index) || index < 0 || index > 100_000) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    if (!text) { res.status(400).json({ success: false, message: 'Write the line (up to 1,000 characters)' }); return; }
    const recording = await ownedRecording(req);
    if (!recording) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    // One atomic write to that line only; the full text follows from the lines.
    const t = await Transcript.findOneAndUpdate(
      { recordingId: recording._id, translations: { $elemMatch: { language, [`lines.${index}`]: { $exists: true } } } },
      { $set: { [`translations.$.lines.${index}.text`]: text, [`translations.$.lines.${index}.edited`]: true } },
      { new: true },
    );
    const tr = t?.translations.find((x) => x.language === language);
    if (!t || !tr?.lines) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const fullText = fullTextOf(tr.lines, language);
    await Transcript.updateOne({ _id: t._id, 'translations.language': language }, { $set: { 'translations.$.fullText': fullText } });
    res.json({ success: true, line: lineView(tr.lines[index]), text: fullText });
  } catch (error) {
    logger.error('editTranslationLine failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save the line' });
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
