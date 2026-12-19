import fs from 'fs';
import { Request, Response } from 'express';
import { LlmError } from '../services/llm';
import { aiRankQuotes, quoteAiState, AI_POOL } from '../services/quoteAi';
import { cardPictures, editableTake, quoteDefaults, speakerPhoto, takeHints, takeLines } from '../services/quoteSource';
import { renderQuotePng } from '../services/quoteRenderService';
import { audiogramSound } from '../services/audiogramSource';
import { REASON_LABELS, scoreSentences, topQuotes, type QuoteCandidate } from '../utils/quoteScore';
import { cleanCardInput } from '../utils/quoteCardRules';
import { DEFAULT_QUOTE_STYLE } from '../utils/quoteCard';
import { tidyQuote } from '../utils/quoteText';
import { logger } from '../utils/logger';

/**
 * Quote cards, finding the line and previewing the card: suggestions scored
 * without a language model (utils/quoteScore), every sentence for "Pick any
 * sentence", the optional AI ranking (not set up until a key is added), and
 * a live preview drawn by the same ffmpeg render as the saved PNG. Saving,
 * the video and downloads are in quoteCardController.
 */

/** Sentences sent for "Pick any sentence"; a long take's tail is reached by search in the picker. */
const MAX_SENTENCES = 2000;
/** Previews drawn at once across the server; a busy answer just waits for the next change. */
const MAX_PREVIEWS = 3;
let previews = 0;

const userOf = (req: Request): string => String(req.user!.userId);

const suggestion = (c: QuoteCandidate) => ({
  index: c.index, startSec: c.startSec, endSec: c.endSec, spoken: c.text, text: tidyQuote(c.text), speaker: c.speaker ?? '',
  score: c.score, reasons: c.reasons.map((r) => REASON_LABELS[r]),
});

/** Which named speakers of the take have a profile photo. */
async function photosOf(take: NonNullable<Awaited<ReturnType<typeof editableTake>>>, names: string[]): Promise<Record<string, boolean>> {
  const out: Record<string, boolean> = {};
  for (const name of names.slice(0, 8)) out[name] = Boolean(await speakerPhoto(take, name));
  return out;
}

/** GET /api/quotes/suggest?recordingId= — the best lines, every sentence, the card's starting look. */
export const suggestQuotes = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userOf(req);
    const take = await editableTake(String(req.query.recordingId ?? ''), userId);
    if (!take) { res.status(404).json({ success: false, message: 'Recording not found' }); return; }
    const [lines, hints, defaults, sound] = await Promise.all([takeLines(String(take._id)), takeHints(take), quoteDefaults(userId, take), audiogramSound(String(take._id))]);
    const scored = scoreSentences(lines.sentences, hints);
    const names = [...new Set(lines.sentences.map((s) => s.speaker).filter((s): s is string => Boolean(s)))];
    res.json({
      success: true,
      suggestions: topQuotes(scored).map(suggestion),
      sentences: scored.slice(0, MAX_SENTENCES).map((c) => ({ index: c.index, startSec: c.startSec, endSec: c.endSec, text: c.text, speaker: c.speaker ?? '', words: c.words })),
      transcript: lines.sentences.length > 0,
      defaults, photos: await photosOf(take, names), hasSound: sound.s3Keys.length > 0, ai: quoteAiState(),
    });
  } catch (error) {
    logger.error('GET /api/quotes/suggest failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not find quotes in this take' });
  }
};

/** POST /api/quotes/ai-rank { recordingId } — the suggestions reordered by AI; 503 while it is not set up. */
export const aiRank = async (req: Request, res: Response): Promise<void> => {
  const state = quoteAiState();
  if (state.state === 'not-set-up') { res.status(503).json({ success: false, ai: state, message: state.message }); return; }
  try {
    const userId = userOf(req);
    const take = await editableTake(String((req.body as { recordingId?: unknown } | undefined)?.recordingId ?? ''), userId);
    if (!take) { res.status(404).json({ success: false, message: 'Recording not found' }); return; }
    const [lines, hints] = await Promise.all([takeLines(String(take._id)), takeHints(take)]);
    const ranked = await aiRankQuotes(userId, topQuotes(scoreSentences(lines.sentences, hints), AI_POOL));
    res.json({ success: true, suggestions: ranked.slice(0, 6).map(suggestion), ai: state });
  } catch (error) {
    if (error instanceof LlmError) {
      const status = error.code === 'unavailable' ? 503 : error.code === 'limit' ? 402 : 502;
      res.status(status).json({ success: false, message: error.message });
      return;
    }
    logger.error('POST /api/quotes/ai-rank failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not rank the quotes' });
  }
};

/** POST /api/quotes/preview { recordingId, text, speaker, show, style } — the card at half size, as a data URL. */
export const previewQuote = async (req: Request, res: Response): Promise<void> => {
  if (previews >= MAX_PREVIEWS) { res.status(429).json({ success: false, message: 'Drawing the last change. One moment.' }); return; }
  previews++;
  let file: string | null = null;
  try {
    const userId = userOf(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const take = await editableTake(String(body.recordingId ?? ''), userId);
    if (!take) { res.status(404).json({ success: false, message: 'Recording not found' }); return; }
    const card = cleanCardInput(body, { text: '', speaker: '', show: '', style: DEFAULT_QUOTE_STYLE });
    if (typeof card === 'string') { res.status(400).json({ success: false, message: card }); return; }
    const pictures = await cardPictures(userId, take, card.style, card.speaker);
    const out = await renderQuotePng({ style: card.style, words: card, picturePath: pictures.picture, logoPath: pictures.logo }, 0.5);
    file = out.outputPath;
    const image = `data:image/png;base64,${fs.readFileSync(out.outputPath).toString('base64')}`;
    res.json({ success: true, image, width: out.width, height: out.height, picture: Boolean(pictures.picture), logo: Boolean(pictures.logo) });
  } catch (error) {
    logger.error('POST /api/quotes/preview failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not draw the card' });
  } finally {
    previews--;
    if (file) fs.rmSync(file, { force: true });
  }
};
