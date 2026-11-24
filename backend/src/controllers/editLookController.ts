import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { Edit } from '../models/Project';
import { LookFile, type ILookFile } from '../models/LookFile';
import { logger } from '../utils/logger';
import { looksLogInput, lutIdOf, lutToLevels, MAX_CUBE_BYTES, parseCube } from '../utils/looks';

/**
 * The colour looks (.cube LUTs) a person imports for the editor, over REST, owner only. A file is read by
 * its content (utils/looks.ts parseCube: sizes, domain, numbers), never its name; what is kept is the cube
 * itself (models/LookFile.ts). Anything not the caller's answers 404.
 */

type LookLean = Pick<ILookFile, 'name' | 'title' | 'size' | 'kind' | 'forLog' | 'sizeBytes' | 'createdAt'> & { _id: mongoose.Types.ObjectId; levels?: unknown };

/** How many looks one person can keep. */
export const MAX_LOOKS = 50;

const userIdOf = (req: Request) => String(req.user?.userId);
const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };
const cleanName = (v: unknown): string => (typeof v === 'string' ? v.replace(/\.cube$/i, '').trim().slice(0, 120) : '');
const validId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{24}$/i.test(v);

const view = (s: LookLean) => ({
  id: lutIdOf(String(s._id)), name: s.name, title: s.title, size: s.size, kind: s.kind, forLog: s.forLog, sizeBytes: s.sizeBytes, createdAt: s.createdAt.toISOString(),
});

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_CUBE_BYTES, files: 1 } }).single('file');

/** Takes the file; a file over the cap is refused with a plain reason before anything is read. */
export function lookUpload(req: Request, res: Response, next: NextFunction): void {
  upload(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') { res.status(413).json({ success: false, message: 'LUT files can be up to 16 MB.' }); return; }
    if (error) { res.status(400).json({ success: false, message: 'Choose one .cube file.' }); return; }
    next();
  });
}

/** POST /api/edit-looks (multipart `file`, optional `name`): a new look in the person's library. */
export const uploadLook = async (req: Request, res: Response): Promise<void> => {
  try {
    const file = req.file;
    if (!file) { res.status(400).json({ success: false, message: 'Choose a .cube file.' }); return; }
    const userId = userIdOf(req);
    if ((await LookFile.countDocuments({ userId })) >= MAX_LOOKS) { res.status(409).json({ success: false, message: `You can keep up to ${MAX_LOOKS} looks. Remove one first.` }); return; }
    const parsed = parseCube(file.buffer.toString('utf8'));
    if (!parsed.ok) { res.status(400).json({ success: false, message: parsed.message }); return; }
    const name = cleanName((req.body as { name?: unknown } | undefined)?.name) || cleanName(file.originalname) || parsed.title || 'Look';
    const row = await LookFile.create({
      userId, name, title: parsed.title, size: parsed.lut.size, kind: parsed.kind, forLog: looksLogInput(parsed.lut, `${name} ${parsed.title}`),
      sizeBytes: file.size, levels: Buffer.from(lutToLevels(parsed.lut)),
    });
    res.status(201).json({ success: true, look: view(row.toObject() as LookLean) });
  } catch (error) {
    logger.error('uploadLook failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not import that look.' });
  }
};

/** GET /api/edit-looks: the person's looks, newest first. */
export const listLooks = async (req: Request, res: Response): Promise<void> => {
  try {
    const rows = await LookFile.find({ userId: userIdOf(req) }).select('-levels').sort({ createdAt: -1 }).limit(MAX_LOOKS).lean<LookLean[]>();
    res.json({ success: true, looks: rows.map(view) });
  } catch (error) {
    logger.error('listLooks failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load your looks.' });
  }
};

/** A lean read gives BSON Binary, not a Buffer. */
function bytesOf(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  const inner = (v as { buffer?: unknown } | null)?.buffer;
  return inner instanceof Uint8Array ? inner : new Uint8Array(0);
}

/** GET /api/edit-looks/:id/data: the cube, `size` points a side, as 16-bit levels (little-endian) in base64. */
export const lookData = async (req: Request, res: Response): Promise<void> => {
  try {
    const s = validId(req.params.id) ? await LookFile.findOne({ _id: req.params.id, userId: userIdOf(req) }).select('size levels').lean<LookLean>() : null;
    if (!s) { notFound(res); return; }
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.json({ success: true, size: s.size, levels: Buffer.from(bytesOf(s.levels)).toString('base64') });
  } catch (error) {
    logger.error('lookData failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the look.' });
  }
};

/** PATCH /api/edit-looks/:id {name} */
export const renameLook = async (req: Request, res: Response): Promise<void> => {
  try {
    const name = cleanName((req.body as { name?: unknown } | undefined)?.name);
    if (!name) { res.status(400).json({ success: false, message: 'Give the look a name.' }); return; }
    const s = validId(req.params.id) ? await LookFile.findOneAndUpdate({ _id: req.params.id, userId: userIdOf(req) }, { $set: { name } }, { new: true }).select('-levels').lean<LookLean>() : null;
    if (!s) { notFound(res); return; }
    res.json({ success: true, look: view(s) });
  } catch (error) {
    logger.error('renameLook failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not rename the look.' });
  }
};

/** How many of the person's edits use a look (people are keyed by id, so the documents are read). */
async function editsUsing(userId: string, lookId: string): Promise<number> {
  const rows = await Edit.find({ userId }).select('timeline.people').lean<Array<{ timeline?: { people?: unknown } }>>();
  return rows.filter((r) => JSON.stringify(r.timeline?.people ?? {}).includes(`"${lookId}"`)).length;
}

/** DELETE /api/edit-looks/:id: refused while one of the person's edits still uses it (its export would lose it). */
export const deleteLook = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userIdOf(req);
    if (!validId(req.params.id)) { notFound(res); return; }
    const s = await LookFile.findOne({ _id: req.params.id, userId }).select('_id').lean<LookLean>();
    if (!s) { notFound(res); return; }
    const using = await editsUsing(userId, lutIdOf(String(s._id)));
    if (using > 0) { res.status(409).json({ success: false, message: `It is used in ${using === 1 ? 'an edit' : `${using} edits`}. Choose another look there first.` }); return; }
    await LookFile.deleteOne({ _id: s._id, userId });
    res.json({ success: true });
  } catch (error) {
    logger.error('deleteLook failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not delete the look.' });
  }
};
