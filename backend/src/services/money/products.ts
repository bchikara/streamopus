import fs from 'fs/promises';
import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import Product, { type IProduct } from '../../models/Product';
import Purchase from '../../models/Purchase';
import Session from '../../models/Session';
import { Track } from '../../models/Track';
import { Export, Recording } from '../../models/Project';
import { env } from '../../config/env';
import { deleteObject, putFileStreamed } from '../r2Service';
import { trashedAny } from '../trash/links';
import { NOT_TRASHED } from '../../utils/trashRules';
import { NOT_TAKEN_DOWN } from '../../models/takedown';
import { MAX_LIVE_PRODUCTS, productFileType, sanitizeProduct, ACCEPTED_FILES, type ProductInput } from '../../utils/payments/productRules';
import { priceText, type TicketCurrency } from '../../utils/payments/ticketRules';
import { frontend } from './creatorMoney';
import { canInProject } from '../workspaceAccess';
import { downloadAllowed } from '../approvals/gates';

/**
 * The creator's products (Gumroad's product list, Vimeo OTT's pay-per-view
 * titles): a file they upload, checked by its first bytes (the name and the
 * browser's type are ignored, except to tell plain-text presets apart) and
 * stored privately in R2; or pay-per-view of one of their own replays or
 * edit exports, resolved when someone watches, so a deleted or trashed
 * source stops playing at once. Every read and write is filtered by the
 * creator's own id.
 */

export const productPageUrl = (publicId: string): string => `${frontend()}/p/${publicId}`;
const PUBLIC_ID = /^[A-Za-z0-9_-]{8,32}$/;

export type Result<T> = { ok: true; value: T } | { ok: false; status: number; message: string };
const no = (status: number, message: string): { ok: false; status: number; message: string } => ({ ok: false, status, message });

export interface ProductView {
  id: string; publicId: string; pageUrl: string; kind: IProduct['kind']; title: string; description: string;
  price: number; currency: string; priceText: string; downloadCap: number; archived: boolean;
  file: { name: string; size: number; label: string } | null; source: { type: string; name: string } | null;
  sold: number; refunded: number;
}

async function sourceName(p: IProduct): Promise<string> {
  if (p.source?.type === 'export' && p.source.exportId) return (await Export.findById(p.source.exportId).select('name').lean<{ name: string }>())?.name ?? 'Export (deleted)';
  if (p.source?.sessionId) return (await Session.findById(p.source.sessionId).select('name').lean<{ name: string }>())?.name ?? 'Show (deleted)';
  return '';
}

async function viewOf(p: IProduct): Promise<ProductView> {
  const [sold, refunded] = await Promise.all([
    Purchase.countDocuments({ productId: p._id, status: { $in: ['paid', 'disputed'] } }),
    Purchase.countDocuments({ productId: p._id, status: 'refunded' }),
  ]);
  return {
    id: String(p._id), publicId: p.publicId, pageUrl: productPageUrl(p.publicId), kind: p.kind, title: p.title, description: p.description,
    price: p.price, currency: p.currency, priceText: priceText(p.price, p.currency), downloadCap: p.downloadCap, archived: Boolean(p.archivedAt),
    file: p.file ? { name: p.file.name, size: p.file.size, label: p.file.label } : null,
    source: p.source ? { type: p.source.type, name: await sourceName(p) } : null, sold, refunded,
  };
}

const uid = (userId: string) => new mongoose.Types.ObjectId(userId);

export async function productsOf(userId: string): Promise<ProductView[]> {
  const rows = await Product.find({ userId: uid(userId) }).sort({ archivedAt: 1, createdAt: -1 }).limit(200);
  return Promise.all(rows.map(viewOf));
}

async function roomForOne(userId: string): Promise<boolean> {
  return (await Product.countDocuments({ userId: uid(userId), archivedAt: null })) < MAX_LIVE_PRODUCTS;
}

const readInput = (body: unknown): ProductInput | string => sanitizeProduct(body, null, { defaultCap: env.PRODUCT_DOWNLOAD_CAP });

/** Reads the first bytes of the uploaded temp file (a type check, never trusting the name or the browser's type). */
async function headOf(file: string): Promise<Uint8Array> {
  const fh = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(4096);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead);
  } finally { await fh.close(); }
}

export interface UploadedFile { path: string; originalname: string; size: number }

/** POST /api/money/products (multipart: `file` + `product` JSON). The temp file is the caller's to remove. */
export async function createFileProduct(userId: string, body: unknown, f: UploadedFile | undefined): Promise<Result<ProductView>> {
  if (!f) return no(400, 'Choose a file to sell.');
  const input = readInput(body);
  if (typeof input === 'string') return no(400, input);
  if (!(await roomForOne(userId))) return no(409, `Up to ${MAX_LIVE_PRODUCTS} products on sale at once. Archive one first.`);
  if (f.size <= 0) return no(400, 'That file is empty.');
  if (f.size > env.PRODUCT_FILE_MAX_MB * 1024 * 1024) return no(413, `Files can be up to ${env.PRODUCT_FILE_MAX_MB} MB.`);
  const type = productFileType(await headOf(f.path), f.originalname);
  if (!type) return no(415, `Cue sells ${ACCEPTED_FILES}.`);
  const key = `money/products/${userId}/${randomUUID()}.${type.ext}`;
  const size = await putFileStreamed(key, f.path, type.contentType);
  const name = f.originalname.replace(/[^\w .()-]/g, '_').slice(0, 120) || `file.${type.ext}`;
  const p = await Product.create({ userId: uid(userId), kind: 'file', ...input, file: { key, name, ext: type.ext, size, contentType: type.contentType, label: type.label } });
  return { ok: true, value: await viewOf(p) };
}

/**
 * A show's replay: the newest finished-show (program) recording of its takes, with the show
 * (project) that take is filed under. The take's projectId is set by the server when it is
 * recorded; Session.projectId is the host's to change, so it never decides where a replay belongs.
 */
async function programOf(sessionId: mongoose.Types.ObjectId): Promise<{ key: string; projectId: mongoose.Types.ObjectId | null } | null> {
  const takes = await Recording.find({ sessionId, ...NOT_TRASHED, ...NOT_TAKEN_DOWN }).select('_id projectId').lean<Array<{ _id: mongoose.Types.ObjectId; projectId?: mongoose.Types.ObjectId }>>();
  if (!takes.length) return null;
  const t = await Track.findOne({ recordingId: { $in: takes.map((x) => x._id) }, sourceType: 'program', s3Key: { $exists: true, $ne: '' } })
    .sort({ createdAt: -1 }).select('s3Key recordingId').lean<{ s3Key: string; recordingId: mongoose.Types.ObjectId }>();
  if (!t) return null;
  return { key: t.s3Key, projectId: takes.find((x) => String(x._id) === String(t.recordingId))?.projectId ?? null };
}

/** A take's finished-show (program) recording: the replay of a show. */
export async function programKeyOf(sessionId: mongoose.Types.ObjectId): Promise<string | null> {
  return (await programOf(sessionId))?.key ?? null;
}

type ExportLean = { _id: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId; name: string; recordingId?: mongoose.Types.ObjectId; editId?: mongoose.Types.ObjectId; files?: Array<{ key: string; contentType?: string }>; createdAt: Date };

const playable = (ex: ExportLean | null): string | null => ex?.files?.find((x) => !x.contentType || /^(video|audio)\//.test(x.contentType))?.key ?? null;

async function ownExport(userId: mongoose.Types.ObjectId, exportId: unknown): Promise<ExportLean | null> {
  if (typeof exportId !== 'string' && !(exportId instanceof mongoose.Types.ObjectId)) return null;
  if (!mongoose.Types.ObjectId.isValid(String(exportId))) return null;
  const ex = await Export.findOne({ _id: exportId, userId, status: { $in: ['ready', 'completed'] } }).select('projectId name recordingId editId files createdAt').lean<ExportLean>();
  return ex && (await mayStillSell(String(userId), ex)) ? ex : null;
}

/**
 * Selling an export is letting it leave the workspace, like a download, a post
 * or an LMS package: the maker must still be able to edit its show and the
 * workspace's approval rule must let it out. Read at every use, so leaving the
 * workspace or an approval taken back stops sales and playback at once.
 */
async function mayStillSell(userId: string, ex: ExportLean): Promise<boolean> {
  if (!(await canInProject(userId, ex.projectId, 'edit'))) return false;
  return (await downloadAllowed(userId, ex)).ok;
}

/**
 * The replay of a show the creator made that they may still sell: the take's own show must be one
 * they can edit (a take with no show is never sold). Null when there is none or they may not.
 */
async function sellableReplay(userId: mongoose.Types.ObjectId, sessionId: unknown): Promise<{ sessionId: mongoose.Types.ObjectId; key: string } | null> {
  if (!mongoose.Types.ObjectId.isValid(String(sessionId))) return null;
  const s = await Session.findOne({ _id: sessionId, userId }).select('_id').lean<{ _id: mongoose.Types.ObjectId }>();
  const replay = s ? await programOf(s._id) : null;
  if (!s || !replay?.projectId || !(await canInProject(String(userId), replay.projectId, 'edit'))) return null;
  return { sessionId: s._id, key: replay.key };
}

/** What a pay-per-view product plays now: its export's file or its show's program recording, or null when gone, trashed or taken down. */
export async function videoKeyOf(p: IProduct): Promise<string | null> {
  if (p.kind !== 'video' || !p.source) return null;
  if (p.source.type === 'export') {
    const ex = await ownExport(p.userId, p.source.exportId ? String(p.source.exportId) : null);
    if (!ex || await trashedAny(ex.recordingId, ex.editId)) return null;
    return playable(ex);
  }
  if (!p.source.sessionId) return null;
  return (await sellableReplay(p.userId, p.source.sessionId))?.key ?? null;
}

export interface SourceOption { type: 'export' | 'replay'; id: string; name: string; at: number }

/** What the creator can sell to watch: finished video or audio exports, and shows with a finished-show recording. */
export async function sourcesOf(userId: string): Promise<SourceOption[]> {
  const me = uid(userId);
  const exports = await Export.find({ userId: me, status: { $in: ['ready', 'completed'] } }).sort({ createdAt: -1 }).limit(40)
    .select('projectId name recordingId editId files createdAt').lean<ExportLean[]>();
  const out: SourceOption[] = [];
  for (const ex of exports) {
    if (playable(ex) && !(await trashedAny(ex.recordingId, ex.editId)) && (await mayStillSell(userId, ex))) out.push({ type: 'export', id: String(ex._id), name: ex.name, at: ex.createdAt.getTime() });
  }
  const sessions = await Session.find({ userId: me, status: { $ne: 'cancelled' } }).sort({ createdAt: -1 }).limit(40).select('name createdAt').lean<Array<{ _id: mongoose.Types.ObjectId; name: string; createdAt: Date }>>();
  for (const s of sessions) if (await sellableReplay(me, s._id)) out.push({ type: 'replay', id: String(s._id), name: s.name, at: s.createdAt.getTime() });
  return out;
}

async function showOfExport(ex: ExportLean): Promise<mongoose.Types.ObjectId | null> {
  if (!ex.recordingId) return null;
  return (await Recording.findById(ex.recordingId).select('sessionId').lean<{ sessionId?: mongoose.Types.ObjectId }>())?.sessionId ?? null;
}

/** POST /api/money/products/video {source: {type, id}, title, description, price, currency} */
export async function createVideoProduct(userId: string, body: unknown): Promise<Result<ProductView>> {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? { ...(body as Record<string, unknown>) } : {};
  const src = b.source && typeof b.source === 'object' ? (b.source as Record<string, unknown>) : {};
  delete b.source;
  const input = readInput(b);
  if (typeof input === 'string') return no(400, input);
  if (!(await roomForOne(userId))) return no(409, `Up to ${MAX_LIVE_PRODUCTS} products on sale at once. Archive one first.`);
  const me = uid(userId);
  let source: IProduct['source'] = null;
  let sessionId: mongoose.Types.ObjectId | null = null;
  if (src.type === 'export') {
    const ex = await ownExport(me, src.id);
    if (!ex || !playable(ex) || await trashedAny(ex.recordingId, ex.editId)) return no(404, 'That export is not ready to sell.');
    source = { type: 'export', exportId: ex._id, sessionId: null };
    sessionId = await showOfExport(ex);
  } else if (src.type === 'replay' && typeof src.id === 'string' && mongoose.Types.ObjectId.isValid(src.id)) {
    const replay = await sellableReplay(me, src.id);
    if (!replay) return no(404, 'That show has no finished recording to sell.');
    source = { type: 'replay', exportId: null, sessionId: replay.sessionId };
    sessionId = replay.sessionId;
  } else return no(400, 'Choose a replay or an export.');
  const p = await Product.create({ userId: me, kind: 'video', ...input, downloadCap: input.downloadCap, source, sessionId });
  return { ok: true, value: await viewOf(p) };
}

/** PATCH /api/money/products/:id {title?, description?, price?, currency?, downloadCap?, archived?} */
export async function updateProduct(userId: string, id: string, body: unknown): Promise<Result<ProductView>> {
  if (!mongoose.Types.ObjectId.isValid(id)) return no(404, 'Product not found.');
  const p = await Product.findOne({ _id: id, userId: uid(userId) });
  if (!p) return no(404, 'Product not found.');
  const b = body && typeof body === 'object' && !Array.isArray(body) ? { ...(body as Record<string, unknown>) } : {};
  const archived = b.archived;
  delete b.archived;
  if (archived !== undefined && typeof archived !== 'boolean') return no(400, 'archived is on or off.');
  const set: Record<string, unknown> = {};
  if (Object.keys(b).length) {
    const sold = Boolean(await Purchase.exists({ productId: p._id, status: { $in: ['pending', 'paid', 'disputed', 'refunded'] } }));
    const prev: ProductInput = { title: p.title, description: p.description, price: p.price, currency: p.currency as TicketCurrency, downloadCap: p.downloadCap };
    const next = sanitizeProduct(b, prev, { sold, defaultCap: env.PRODUCT_DOWNLOAD_CAP });
    if (typeof next === 'string') return no(400, next);
    Object.assign(set, next);
  }
  if (archived === false && p.archivedAt && !(await roomForOne(userId))) return no(409, `Up to ${MAX_LIVE_PRODUCTS} products on sale at once.`);
  if (archived !== undefined) set.archivedAt = archived ? new Date() : null;
  const saved = await Product.findOneAndUpdate({ _id: p._id, userId: p.userId }, { $set: set }, { new: true });
  return saved ? { ok: true, value: await viewOf(saved) } : no(404, 'Product not found.');
}

/**
 * DELETE /api/money/products/:id: only a product nobody has bought (buyers
 * keep their access; archive one that sold). Its stored file goes too.
 */
export async function deleteProduct(userId: string, id: string): Promise<Result<true>> {
  if (!mongoose.Types.ObjectId.isValid(id)) return no(404, 'Product not found.');
  const p = await Product.findOne({ _id: id, userId: uid(userId) });
  if (!p) return no(404, 'Product not found.');
  if (await Purchase.exists({ productId: p._id, status: { $ne: 'expired' } })) return no(409, 'People have bought this. Archive it instead, so they keep what they paid for.');
  await Product.deleteOne({ _id: p._id });
  await Purchase.deleteMany({ productId: p._id });
  if (p.file?.key) await deleteObject(p.file.key);
  return { ok: true, value: true };
}

export async function findProductByPublicId(publicId: unknown): Promise<IProduct | null> {
  if (typeof publicId !== 'string' || !PUBLIC_ID.test(publicId)) return null;
  return Product.findOne({ publicId });
}
