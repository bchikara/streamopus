import { execFile } from 'child_process';
import { promisify } from 'util';
import mongoose from 'mongoose';
import SlideNote from '../models/SlideNote';
import Setup from '../models/Setup';
import Template from '../models/Template';
import { logger } from '../utils/logger';
import { cleanNote, splitPageText } from '../utils/presenter';

/**
 * Speaker notes for slides (models/SlideNote.ts). A PDF's page text is the
 * default note for each imported page (Poppler's pdftotext, already on any
 * server that renders slides with pdftoppm); without it the notes start empty
 * and the presenter types their own.
 */

const run = promisify(execFile);

/** The text of each of the first `pages` pages of a PDF on disk, or [] when the server cannot read text. */
export async function pdfPageTexts(input: string, pages: number): Promise<string[]> {
  try {
    const { stdout } = await run('pdftotext', ['-layout', '-enc', 'UTF-8', '-l', String(pages), input, '-'], { timeout: 60_000, maxBuffer: 16 * 1024 * 1024 });
    return splitPageText(String(stdout), pages);
  } catch (error) {
    logger.debug('No page text for slide notes', { error: (error as Error).message });
    return [];
  }
}

/** Default notes for freshly imported pages; a note already there (edited) is never replaced. */
export async function saveDefaultNotes(userId: string | null, srcs: string[], texts: string[]): Promise<void> {
  const owner = userId && mongoose.Types.ObjectId.isValid(userId) ? new mongoose.Types.ObjectId(userId) : undefined;
  const ops = srcs.flatMap((src, i) => (texts[i] ? [{ updateOne: { filter: { src }, update: { $setOnInsert: { src, text: texts[i], ...(owner ? { userId: owner } : {}) } }, upsert: true } }] : []));
  if (ops.length) await SlideNote.bulkWrite(ops, { ordered: false });
}

/** Notes for a deck's pictures, in the deck's order ('' where none). */
export async function notesFor(srcs: string[]): Promise<string[]> {
  if (!srcs.length) return [];
  const rows = await SlideNote.find({ src: { $in: srcs } }).select('src text').lean();
  const by = new Map(rows.map((r) => [r.src, r.text]));
  return srcs.map((s) => by.get(s) ?? '');
}

/** Saves a typed note; a new row records who typed it so it goes with their account. */
export async function setNote(src: string, raw: unknown, userId?: string): Promise<string | null> {
  const text = cleanNote(raw);
  if (text === null) return null;
  const owner = userId && mongoose.Types.ObjectId.isValid(userId) ? { userId: new mongoose.Types.ObjectId(userId) } : {};
  await SlideNote.updateOne({ src }, { $set: { text }, $setOnInsert: owner }, { upsert: true });
  return text;
}

const SLIDE_SRC = /\/api\/setups\/assets\/[A-Za-z0-9._-]+/g;

/** Slide picture addresses a setup (or any scene data) refers to. */
export function slideSrcsIn(docs: unknown[]): string[] {
  const out = new Set<string>();
  for (const d of docs) for (const m of JSON.stringify(d).matchAll(SLIDE_SRC)) out.add(m[0]);
  return [...out];
}

/**
 * After a setup is deleted: notes of its slides go, unless another of the
 * owner's setups or templates still shows that slide.
 */
export async function deleteNotesOfSetup(setup: { _id: unknown; userId?: unknown }): Promise<number> {
  const srcs = slideSrcsIn([setup]);
  if (!srcs.length) return 0;
  const [setups, templates] = await Promise.all([
    Setup.find({ userId: setup.userId, _id: { $ne: setup._id } }).lean(),
    Template.find({ userId: setup.userId }).lean(),
  ]);
  const used = new Set(slideSrcsIn([...setups, ...templates]));
  const gone = srcs.filter((s) => !used.has(s));
  if (!gone.length) return 0;
  const r = await SlideNote.deleteMany({ src: { $in: gone } });
  return r.deletedCount ?? 0;
}

/** With the account: notes it typed or imported, and notes on slides its setups, templates and library hold. */
export async function deleteNotesOfUser(userId: mongoose.Types.ObjectId, srcs: string[]): Promise<void> {
  await SlideNote.deleteMany({ $or: [{ userId }, { src: { $in: srcs } }] });
}
