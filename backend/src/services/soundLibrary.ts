import mongoose from 'mongoose';
import { SoundFile } from '../models/SoundFile';
import { soundFileOf } from '../utils/editSounds';
import type { EditDoc } from '../utils/editSchema';
import { removeStoredSound } from './soundFiles';
import { logger } from '../utils/logger';

/**
 * Who may use which uploaded sound. An edit may only hold sounds its owner
 * uploaded (or outside https sounds and scene videos, as before): a sound
 * address copied from someone else's edit is dropped when the edit is saved,
 * so it can never be played or exported from another account.
 */

/** The same document without the uploaded sounds that are neither `userId`'s nor the edit maker's (a teammate saving it, services/workspaceAccess.ts). */
export async function keepOwnSounds(doc: EditDoc, userId: string, makerId?: string): Promise<EditDoc> {
  const files = [...new Set(doc.sounds.map((s) => soundFileOf(s.src)).filter((f): f is string => Boolean(f)))];
  if (files.length === 0) return doc;
  const owned = new Set((await SoundFile.find({ userId: { $in: makerId && makerId !== userId ? [userId, makerId] : [userId] }, file: { $in: files } }).select('file').lean<Array<{ file: string }>>()).map((s) => s.file));
  const sounds = doc.sounds.filter((s) => { const f = soundFileOf(s.src); return !f || owned.has(f); });
  return sounds.length === doc.sounds.length ? doc : { ...doc, sounds };
}

/** Removes every sound an account uploaded, files and rows (account deletion). */
export async function deleteSoundFiles(userId: mongoose.Types.ObjectId): Promise<void> {
  const rows = await SoundFile.find({ userId }).select('file').lean<Array<{ file: string }>>();
  for (const r of rows) if (!(await removeStoredSound(r.file))) logger.warn('Stored sound not deleted', { file: r.file });
  await SoundFile.deleteMany({ userId });
}
