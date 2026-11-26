import { Request, Response, NextFunction } from 'express';
import { pipeline } from 'stream/promises';
import mongoose from 'mongoose';
import multer from 'multer';
import { Edit } from '../models/Project';
import { SoundFile, type ISoundFile } from '../models/SoundFile';
import { checkSound, MAX_SOUND_BYTES, PEAKS_PER_SEC, removeStoredSound, SOUND_KEY_PREFIX, SOUND_MIME, storeSound, type SoundFormat } from '../services/soundFiles';
import { streamService } from '../services/streamService';
import { logger } from '../utils/logger';
import { assetOwnerFor } from '../services/assets/owner';
import { registerAsset } from '../services/assets/registry';
import { forgetAssetBySrc } from '../services/assets/manage';

/**
 * The sounds a person uploads for the editor (music, effects, voiceovers),
 * over REST, owner only. Upload checks the file by its content
 * (services/soundFiles.ts); playing goes through this server so only the
 * owner can hear it; anything not the caller's answers 404.
 */

type SoundLean = Pick<ISoundFile, 'file' | 'name' | 'format' | 'mime' | 'sizeBytes' | 'duration' | 'createdAt'> & { _id: mongoose.Types.ObjectId; peaks?: Buffer };

const userIdOf = (req: Request) => String(req.user?.userId);
const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };
const cleanName = (v: unknown): string => (typeof v === 'string' ? v.replace(/\.[a-z0-9]{2,4}$/i, '').trim().slice(0, 120) : '');
const validId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) && /^[0-9a-f]{24}$/i.test(v);

/** A lean read gives BSON Binary, not a Buffer. */
function bytesOf(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  const inner = (v as { buffer?: unknown } | null)?.buffer;
  return inner instanceof Uint8Array ? inner : new Uint8Array(0);
}

export const soundView = (s: SoundLean) => ({
  id: String(s._id), name: s.name, src: `/api/setups/assets/${s.file}`, file: s.file, format: s.format,
  sizeBytes: s.sizeBytes, duration: s.duration, createdAt: s.createdAt.toISOString(),
});

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_SOUND_BYTES, files: 1 } }).single('file');

/** Takes the file; a file over the cap is refused with a plain reason before anything is checked. */
export function soundUpload(req: Request, res: Response, next: NextFunction): void {
  upload(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') { res.status(413).json({ success: false, message: 'Sound files can be up to 50 MB.' }); return; }
    if (error) { res.status(400).json({ success: false, message: 'Choose one sound file.' }); return; }
    next();
  });
}

/** POST /api/edit-sounds (multipart `file`, optional `name`): a new sound in the person's library. */
export const uploadSound = async (req: Request, res: Response): Promise<void> => {
  try {
    const file = req.file;
    if (!file) { res.status(400).json({ success: false, message: 'Choose a sound file.' }); return; }
    const checked = await checkSound(file.buffer);
    if (!checked.ok) { res.status(400).json({ success: false, message: checked.message }); return; }
    // A take recorded in the editor arrives as WebM or MP4 and is stored as the M4A made from it.
    const bytes = checked.buffer ?? file.buffer;
    const stored = await storeSound(bytes, checked.format);
    const name = cleanName((req.body as { name?: unknown } | undefined)?.name) || cleanName(file.originalname) || 'Sound';
    const row = await SoundFile.create({
      userId: userIdOf(req), file: stored, name, format: checked.format, mime: SOUND_MIME[checked.format],
      sizeBytes: bytes.length, duration: checked.duration, peaks: checked.peaks,
    });
    const owner = assetOwnerFor(userIdOf(req));
    // The same sound shows in the asset library, so it can be reused anywhere (services/assets/).
    if (owner) await registerAsset(owner, { src: `/api/setups/assets/${stored}`, kind: 'sound', name, sizeBytes: bytes.length, mime: SOUND_MIME[checked.format], source: 'editor', soundId: row._id as mongoose.Types.ObjectId });
    res.status(201).json({ success: true, sound: soundView(row.toObject() as SoundLean) });
  } catch (error) {
    logger.error('uploadSound failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not upload that sound.' });
  }
};

/** GET /api/edit-sounds: the person's sounds, newest first. */
export const listSounds = async (req: Request, res: Response): Promise<void> => {
  try {
    const rows = await SoundFile.find({ userId: userIdOf(req) }).select('-peaks').sort({ createdAt: -1 }).limit(500).lean<SoundLean[]>();
    res.json({ success: true, sounds: rows.map(soundView) });
  } catch (error) {
    logger.error('listSounds failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load your sounds.' });
  }
};

const owned = (id: unknown, userId: string) => (validId(id) ? SoundFile.findOne({ _id: id, userId }).lean<SoundLean>() : Promise.resolve(null));

/** GET /api/edit-sounds/:id/peaks: the waveform, loudest sample per 50 ms as 0..255. */
export const soundPeaks = async (req: Request, res: Response): Promise<void> => {
  try {
    const s = await owned(req.params.id, userIdOf(req));
    if (!s) { notFound(res); return; }
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.json({ success: true, per: PEAKS_PER_SEC, peaks: Array.from(bytesOf(s.peaks)) });
  } catch (error) {
    logger.error('soundPeaks failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the waveform.' });
  }
};

/** PATCH /api/edit-sounds/:id {name} */
export const renameSound = async (req: Request, res: Response): Promise<void> => {
  try {
    const name = cleanName((req.body as { name?: unknown } | undefined)?.name);
    if (!name) { res.status(400).json({ success: false, message: 'Give the sound a name.' }); return; }
    const s = validId(req.params.id) ? await SoundFile.findOneAndUpdate({ _id: req.params.id, userId: userIdOf(req) }, { $set: { name } }, { new: true }).select('-peaks').lean<SoundLean>() : null;
    if (!s) { notFound(res); return; }
    res.json({ success: true, sound: soundView(s) });
  } catch (error) {
    logger.error('renameSound failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not rename the sound.' });
  }
};

/** DELETE /api/edit-sounds/:id: refused while one of the person's edits still uses it (its export would fail). */
export const deleteSound = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userIdOf(req);
    const s = await owned(req.params.id, userId);
    if (!s) { notFound(res); return; }
    const using = await Edit.countDocuments({ userId, 'timeline.sounds.src': `/api/setups/assets/${s.file}` });
    if (using > 0) { res.status(409).json({ success: false, message: `It is used in ${using === 1 ? 'an edit' : `${using} edits`}. Remove it there first.` }); return; }
    await SoundFile.deleteOne({ _id: s._id, userId });
    if (!(await removeStoredSound(s.file))) logger.warn('Stored sound not deleted', { file: s.file });
    const owner = assetOwnerFor(userId);
    if (owner) await forgetAssetBySrc(owner, `/api/setups/assets/${s.file}`);
    res.json({ success: true });
  } catch (error) {
    logger.error('deleteSound failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not delete the sound.' });
  }
};

function byteRange(header: string | undefined, size: number): { start: number; end: number } | null | 'bad' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'bad';
  const start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
  const end = m[1] === '' || m[2] === '' ? size - 1 : Math.min(size - 1, Number(m[2]));
  return start <= end && start < size ? { start, end } : 'bad';
}

/** GET /api/edit-sounds/file/:file: the sound itself, with ranges, for its owner only (the editor's preview plays it). */
export const playSound = async (req: Request, res: Response): Promise<void> => {
  try {
    const file = req.params.file;
    if (typeof file !== 'string' || !/^[0-9a-f-]{36}\.(mp3|wav|m4a|ogg|aac)$/.test(file)) { notFound(res); return; }
    const s = await SoundFile.findOne({ file, userId: userIdOf(req) }).select('file format').lean<{ file: string; format: SoundFormat }>();
    if (!s) { notFound(res); return; }
    const key = `${SOUND_KEY_PREFIX}${s.file}`;
    const info = await streamService.getR2FileInfo(key);
    if (!info.exists || info.size === 0) { notFound(res); return; }
    const range = byteRange(req.headers.range, info.size);
    if (range === 'bad') { res.status(416).setHeader('Content-Range', `bytes */${info.size}`).end(); return; }
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', SOUND_MIME[s.format]);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (range) { res.status(206).setHeader('Content-Range', `bytes ${range.start}-${range.end}/${info.size}`); }
    res.setHeader('Content-Length', range ? range.end - range.start + 1 : info.size);
    const body = await streamService.createR2ReadStream(key, range?.start, range?.end);
    await pipeline(body, res).catch(() => undefined);
  } catch (error) {
    logger.error('playSound failed', error as Error);
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Could not play the sound.' });
  }
};
