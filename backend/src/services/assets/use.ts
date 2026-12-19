import { randomUUID } from 'crypto';
import { readFile, unlink, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { Asset, type IAsset } from '../../models/Asset';
import { Edit } from '../../models/Project';
import { SoundFile, type ISoundFile } from '../../models/SoundFile';
import { admitFile } from '../media/admit';
import { prepareStill } from '../media/still';
import { downloadFromR2, deleteTempFile, putFileStreamed } from '../r2Service';
import { ownedRecording } from '../editSource';
import { storeAsset } from '../setupAssets';
import { checkSound, SOUND_MIME, storeSound } from '../soundFiles';
import { createStillRecording } from '../stillRecording';
import { createRecordingFromFile } from '../uploadRecordingService';
import { refuseStorage } from '../usage';
import { ownerScope, type AssetOwner } from './owner';
import { sceneSrcOf } from './rules';
import { forgetUsage } from './usage';
import { srcsOf } from './registry';

/**
 * Using a library file somewhere ("From your library" in a picker). Most places take the file's own
 * address. Two need a copy of their own, made once and remembered on the row so usage stays counted
 * against the one asset: a scene needs a public address (the stream renderer has no account), and the
 * editor's sounds are private rows with a waveform (models/SoundFile.ts). The editor's media bin takes a
 * file as media of the show, like an upload there (a picture becomes a still, a video or sound a file
 * that is prepared like any added file).
 */

export type UseResult<T> = { ok: true; value: T } | { ok: false; status: number; message: string };
const no = <T>(status: number, message: string): UseResult<T> => ({ ok: false, status, message });

/** The file's bytes, from storage (or the local backgrounds folder). */
export async function bytesOf(a: Pick<IAsset, 'src'>): Promise<Buffer> {
  if (a.src.startsWith('/uploads/backgrounds/')) {
    const name = path.basename(a.src);
    if (!/^[\w.-]+$/.test(name)) throw new Error('bad background name');
    return readFile(path.join(process.cwd(), 'uploads', 'backgrounds', name));
  }
  const local = await downloadFromR2(`uploads/setup-assets/${a.src.slice('/api/setups/assets/'.length)}`);
  try { return await readFile(local); } finally { await deleteTempFile(local); }
}

async function remember(owner: AssetOwner, a: IAsset, copy: string, extra: Record<string, unknown> = {}): Promise<void> {
  await Asset.updateOne({ _id: a._id, ...ownerScope(owner) }, { $addToSet: { copies: copy }, $set: extra });
  forgetUsage(owner);
}

/** An address a scene, brand, edit background or audiogram can load. */
export async function useInScene(owner: AssetOwner, a: IAsset): Promise<UseResult<{ url: string }>> {
  // A 3D model is only ever its own address (the 3D source), never copied as a picture or clip.
  if (a.kind === 'model') return no(400, 'A 3D model can only be used in a 3D source.');
  const ready = sceneSrcOf(srcsOf(a));
  // The picker is about to store it somewhere: the next usage read must look again.
  if (ready) { forgetUsage(owner); return { ok: true, value: { url: ready } }; }
  const stored = await storeAsset(await bytesOf(a), a.kind);
  if (!stored.ok) return no(stored.status, stored.message);
  await remember(owner, a, stored.url);
  return { ok: true, value: { url: stored.url } };
}

/** The editor's sound row for it, made (with its waveform) the first time. */
export async function useAsEditorSound(owner: AssetOwner, a: IAsset): Promise<UseResult<ISoundFile>> {
  if (a.kind !== 'sound') return no(400, 'Only sounds can go in the sound list.');
  if (a.soundId) {
    const have = await SoundFile.findOne({ _id: a.soundId, ...ownerScope(owner) });
    if (have) return { ok: true, value: have };
  }
  const checked = await checkSound(await bytesOf(a));
  if (!checked.ok) return no(400, checked.message);
  const bytes = checked.buffer ?? (await bytesOf(a));
  const file = await storeSound(bytes, checked.format);
  const row = await SoundFile.create({
    ...ownerScope(owner), file, name: a.name, format: checked.format, mime: SOUND_MIME[checked.format],
    sizeBytes: bytes.length, duration: checked.duration, peaks: checked.peaks,
  });
  await remember(owner, a, `/api/setups/assets/${file}`, { soundId: row._id });
  return { ok: true, value: row };
}

/** The take of one of the owner's edits, or null. */
async function editTake(owner: AssetOwner, editId: unknown) {
  if (typeof editId !== 'string' || !mongoose.Types.ObjectId.isValid(editId)) return null;
  // The take's show decides ownership (edits made before Edit.userId was kept do not have it).
  const edit = await Edit.findById(editId).select('recordingId').lean<{ recordingId: mongoose.Types.ObjectId }>();
  return edit ? ownedRecording(String(edit.recordingId), String(owner.userId)) : null;
}

const EXT: Record<string, string> = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/aac': 'aac' };

/** A video or sound as an added file of the show: its own stored copy (the show's delete removes it), prepared like any upload. */
async function addMediaFile(owner: AssetOwner, a: IAsset, projectId: mongoose.Types.ObjectId, bytes: Buffer): Promise<UseResult<{ recordingId: string }>> {
  const ext = EXT[a.mime] ?? (a.kind === 'video' ? 'mp4' : 'm4a');
  const local = path.join(os.tmpdir(), `cue-library-${randomUUID()}.${ext}`);
  await writeFile(local, bytes);
  try {
    const admitted = await admitFile(local);
    if (!admitted.ok) return no(admitted.status, admitted.message);
    const r2Key = `uploads/library/${randomUUID()}.${ext}`;
    const size = await putFileStreamed(r2Key, local, admitted.probe.mimeType || a.mime || 'application/octet-stream');
    const rec = await createRecordingFromFile({ userId: String(owner.userId), projectId: String(projectId), name: a.name, size, r2Key, probe: admitted.probe });
    return { ok: true, value: { recordingId: String(rec._id) } };
  } finally {
    await unlink(local).catch(() => undefined);
  }
}

/** Into the media bin of the show an edit belongs to. */
export async function useInBin(owner: AssetOwner, a: IAsset, editId: unknown): Promise<UseResult<{ recordingId: string }>> {
  const take = await editTake(owner, editId);
  if (!take) return no(404, 'That edit is not there any more.');
  const refused = await refuseStorage(String(owner.userId), a.sizeBytes);
  if (refused) return no(402, refused);
  const bytes = await bytesOf(a);
  if (a.kind === 'image') {
    const still = await prepareStill(bytes);
    if (!still.ok) return no(still.status, a.mime === 'image/gif' || a.mime === 'image/svg+xml' ? 'The editor takes JPG, PNG and WebP pictures. This one is a GIF or SVG.' : still.message);
    const rec = await createStillRecording({ userId: String(owner.userId), projectId: take.projectId, name: a.name, still: still.still });
    return { ok: true, value: { recordingId: String(rec._id) } };
  }
  return addMediaFile(owner, a, take.projectId, bytes);
}
