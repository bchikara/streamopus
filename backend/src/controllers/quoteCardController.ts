import fs from 'fs';
import mongoose from 'mongoose';
import { Request, Response } from 'express';
import { QuoteCard, type IQuoteCard } from '../models/QuoteCard';
import { addQuoteVideoJob } from '../queues/quoteVideoQueue';
import { cardPictures, editableTake, quoteDefaults, takeLines, type TakeRef } from '../services/quoteSource';
import { renderQuotePng } from '../services/quoteRenderService';
import { audiogramSound } from '../services/audiogramSource';
import { R2FileManager, deleteObject, getPresignedDownloadUrl } from '../services/r2Service';
import { cleanCardInput, quoteLook, videoRange, type QuoteCardInput } from '../utils/quoteCardRules';
import { tidyQuote } from '../utils/quoteText';
import { logger } from '../utils/logger';

/**
 * Saved quote cards (models/QuoteCard): made from a line of a take, drawn as
 * a PNG when saved, optionally as a short video, listed in the Library's
 * Moments tab and downloaded from there. Every query is scoped to the
 * signed-in owner.
 */

const isId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);
const userOf = (req: Request): string => String(req.user!.userId);
const MAX_LIST_TAKES = 50;

export function presentCard(c: IQuoteCard) {
  const look = quoteLook(c);
  return {
    id: String(c._id), recordingId: String(c.recordingId), startSec: c.startSec, endSec: c.endSec,
    text: c.text, spoken: c.spoken, speaker: c.speaker, show: c.show, style: c.style,
    png: c.png ? { width: c.png.width, height: c.png.height, size: c.png.size, upToDate: c.png.look === look } : null,
    video: { status: c.video?.status ?? 'none', progress: c.video?.progress ?? null, upToDate: c.video?.file?.look === look, error: c.video?.status === 'error' ? 'Could not make the video. Try again.' : null },
    createdAt: c.createdAt,
  };
}

/** Draws the card and stores the PNG, replacing the one before. */
async function savePng(card: IQuoteCard, take: TakeRef): Promise<void> {
  const pictures = await cardPictures(String(card.userId), take, card.style, card.speaker);
  const out = await renderQuotePng({ style: card.style, words: card, picturePath: pictures.picture, logoPath: pictures.logo });
  try {
    const { key } = await R2FileManager.uploadToR2(out.outputPath, 'image');
    const old = card.png?.s3Key;
    card.png = { s3Key: key, size: out.size, width: out.width, height: out.height, look: quoteLook(card) };
    await card.save();
    if (old && old !== key) await deleteObject(old);
  } finally {
    fs.rmSync(out.outputPath, { force: true });
  }
}

async function ownedCard(req: Request): Promise<IQuoteCard | null> {
  if (!isId(req.params.id)) return null;
  return QuoteCard.findOne({ _id: req.params.id, userId: userOf(req) });
}

/** GET /api/quotes?recordingIds=a,b — the person's cards for these takes, newest first. */
export const listQuoteCards = async (req: Request, res: Response): Promise<void> => {
  try {
    const ids = String(req.query.recordingIds ?? '').split(',').filter(isId).slice(0, MAX_LIST_TAKES);
    if (!ids.length) { res.json({ success: true, cards: [] }); return; }
    const cards = await QuoteCard.find({ userId: userOf(req), recordingId: { $in: ids } }).sort({ createdAt: -1 }).limit(200);
    res.json({ success: true, cards: cards.map(presentCard) });
  } catch (error) {
    logger.error('GET /api/quotes failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not load the quote cards' });
  }
};

/** POST /api/quotes { recordingId, startSec, endSec, text?, speaker?, show?, style? } — saves the card and draws its PNG. */
export const createQuoteCard = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userOf(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const take = await editableTake(String(body.recordingId ?? ''), userId);
    if (!take) { res.status(404).json({ success: false, message: 'Recording not found' }); return; }
    const start = Number(body.startSec);
    const end = Number(body.endSec);
    if (!(start >= 0 && end > start && end - start <= 120)) { res.status(400).json({ success: false, message: 'Choose a line of the take.' }); return; }
    const lines = await takeLines(String(take._id));
    const spoken = lines.sentences.filter((s) => s.startSec >= start - 0.05 && s.endSec <= end + 0.05).map((s) => s.text).join(' ');
    const defaults = await quoteDefaults(userId, take);
    const base: QuoteCardInput = { text: tidyQuote(spoken), speaker: lines.sentences.find((s) => s.startSec >= start - 0.05)?.speaker ?? '', show: defaults.show, style: defaults.style };
    const input = cleanCardInput(body, base);
    if (typeof input === 'string') { res.status(400).json({ success: false, message: input }); return; }
    const card = new QuoteCard({ userId, projectId: take.projectId, recordingId: take._id, startSec: start, endSec: end, spoken, ...input });
    await card.save();
    // A card that could not be drawn is not kept: nothing half-made shows in the list.
    await savePng(card, take).catch(async (error: Error) => { await QuoteCard.deleteOne({ _id: card._id }); throw error; });
    res.status(201).json({ success: true, card: presentCard(card) });
  } catch (error) {
    logger.error('POST /api/quotes failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not make the quote card' });
  }
};

/** PATCH /api/quotes/:id { text?, speaker?, show?, style? } — saves the change and draws the PNG again. */
export const updateQuoteCard = async (req: Request, res: Response): Promise<void> => {
  try {
    const card = await ownedCard(req);
    if (!card) { res.status(404).json({ success: false, message: 'Quote card not found' }); return; }
    if (card.video.status === 'rendering') { res.status(409).json({ success: false, message: 'The video is being made. Change the card once it finishes.' }); return; }
    const input = cleanCardInput(req.body, { text: card.text, speaker: card.speaker, show: card.show, style: card.style });
    if (typeof input === 'string') { res.status(400).json({ success: false, message: input }); return; }
    Object.assign(card, input);
    await card.save();
    const take = await editableTake(String(card.recordingId), userOf(req));
    if (take) await savePng(card, take);
    res.json({ success: true, card: presentCard(card) });
  } catch (error) {
    logger.error('PATCH /api/quotes/:id failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save this change' });
  }
};

/** DELETE /api/quotes/:id — the card and its files. */
export const deleteQuoteCard = async (req: Request, res: Response): Promise<void> => {
  try {
    const card = await ownedCard(req);
    if (!card) { res.status(404).json({ success: false, message: 'Quote card not found' }); return; }
    await QuoteCard.deleteOne({ _id: card._id });
    for (const key of [card.png?.s3Key, card.video.file?.s3Key]) if (key) await deleteObject(key);
    res.json({ success: true });
  } catch (error) {
    logger.error('DELETE /api/quotes/:id failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not delete the card' });
  }
};

/** GET /api/quotes/:id — one card (polled while its video is made). */
export const getQuoteCard = async (req: Request, res: Response): Promise<void> => {
  const card = await ownedCard(req).catch(() => null);
  if (!card) { res.status(404).json({ success: false, message: 'Quote card not found' }); return; }
  res.json({ success: true, card: presentCard(card) });
};

/** POST /api/quotes/:id/video — makes the short video of the line (queues/quoteVideoQueue). */
export const makeQuoteVideo = async (req: Request, res: Response): Promise<void> => {
  try {
    const card = await ownedCard(req);
    if (!card) { res.status(404).json({ success: false, message: 'Quote card not found' }); return; }
    if (card.video.status === 'rendering') { res.json({ success: true, card: presentCard(card) }); return; }
    const sound = await audiogramSound(String(card.recordingId));
    if (!sound.s3Keys.length) { res.status(409).json({ success: false, message: 'This take has no sound yet, so there is no video to make.' }); return; }
    const range = videoRange(card.startSec, card.endSec, 0);
    card.video = { status: 'rendering', progress: 0, ...(card.video.file ? { file: card.video.file } : {}) };
    await card.save();
    try {
      await addQuoteVideoJob(String(card._id), userOf(req), range.endSec - range.startSec);
    } catch (error) {
      await QuoteCard.updateOne({ _id: card._id }, { $set: { 'video.status': card.video.file ? 'ready' : 'none' } });
      throw error;
    }
    res.status(202).json({ success: true, card: presentCard(card) });
  } catch (error) {
    logger.error('POST /api/quotes/:id/video failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not start the video' });
  }
};

/** GET /api/quotes/:id/download?kind=png|mp4&inline=1 — a short-lived link that saves the file under the card's name. */
export const downloadQuoteCard = async (req: Request, res: Response): Promise<void> => {
  try {
    const card = await ownedCard(req);
    if (!card) { res.status(404).json({ success: false, message: 'Quote card not found' }); return; }
    const video = req.query.kind === 'mp4';
    const file = video ? (card.video.status === 'ready' ? card.video.file : undefined) : card.png;
    if (!file) { res.status(409).json({ success: false, message: video ? 'The video is not made yet.' : 'The card is not drawn yet.' }); return; }
    const base = card.text.replace(/[^\w -]/g, '').trim().split(/\s+/).slice(0, 6).join(' ') || 'quote';
    const name = `${base} ${file.width}x${file.height}.${video ? 'mp4' : 'png'}`;
    // `inline=1` is for showing the card on the page; otherwise the browser saves it under its name.
    const url = await getPresignedDownloadUrl(file.s3Key, 3600, req.query.inline === '1' ? undefined : name);
    res.json({ success: true, url, expiresIn: 3600 });
  } catch (error) {
    logger.error('GET /api/quotes/:id/download failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not create download link' });
  }
};
