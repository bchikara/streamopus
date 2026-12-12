import { randomUUID } from 'crypto';
import { GuestBooking, type IGuestBooking } from '../../models/GuestBooking';
import { deleteObject, getSmallObject, putBuffer } from '../r2Service';
import { jpegImage, MAX_PIXELS } from '../../utils/pdf/pdfImage';
import type { Done, Fail } from './pages';

/**
 * The guest's headshot: PNG, JPEG or WebP, decided by the bytes (never the
 * name or the browser's type), at most 2 MB and 4096x4096. A PNG's chunks
 * are walked (IHDR first with a real size, IDAT, IEND at the end), a JPEG's
 * frame header is read (utils/pdf/pdfImage.ts), a WebP's RIFF size and VP8
 * chunk are checked, so a file that only starts like a picture is refused
 * without decoding pixels on a public endpoint. SVG and GIF are
 * refused. Stored privately under the booking; served only to the host and
 * the guest's own link, as an attachment-safe image with nosniff.
 */

export const MAX_HEADSHOT_BYTES = 2 * 1024 * 1024;
const PREFIX = 'uploads/guest-headshots/';
const fail = (status: number, message: string): Fail => ({ ok: false, status, message });

type Kind = { ext: 'png' | 'jpg' | 'webp'; type: string };

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A PNG whose chunks line up from IHDR to IEND, with a real size. */
function wellFormedPng(buf: Buffer): boolean {
  if (buf.length < 45 || !buf.subarray(0, 8).equals(PNG_SIG) || buf.toString('latin1', 12, 16) !== 'IHDR') return false;
  const w = buf.readUInt32BE(16); const h = buf.readUInt32BE(20);
  if (!w || !h || w * h > MAX_PIXELS) return false;
  let i = 8; let idat = false;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString('latin1', i + 4, i + 8);
    if (!/^[A-Za-z]{4}$/.test(type) || i + 12 + len > buf.length) return false;
    if (type === 'IDAT') idat = true;
    if (type === 'IEND') return idat;
    i += 12 + len;
  }
  return false;
}

export function sniffHeadshot(buf: Buffer): Kind | null {
  if (buf.length < 16) return null;
  if (buf[0] === 0x89) return wellFormedPng(buf) ? { ext: 'png', type: 'image/png' } : null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return jpegImage(buf) ? { ext: 'jpg', type: 'image/jpeg' } : null;
  const riff = buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP';
  const chunk = buf.subarray(12, 16).toString('latin1');
  if (riff && (chunk === 'VP8 ' || chunk === 'VP8L' || chunk === 'VP8X') && buf.readUInt32LE(4) + 8 <= buf.length + 1 && buf.length >= 30) return { ext: 'webp', type: 'image/webp' };
  return null;
}

export async function storeHeadshot(b: IGuestBooking, body: unknown): Promise<Done<true>> {
  if (!Buffer.isBuffer(body) || !body.length) return fail(400, 'Choose a photo.');
  if (body.length > MAX_HEADSHOT_BYTES) return fail(413, 'Photos can be up to 2 MB.');
  const kind = sniffHeadshot(body);
  if (!kind) return fail(400, 'Use a JPG, PNG or WebP photo.');
  const key = `${PREFIX}${String(b._id)}/${randomUUID()}.${kind.ext}`;
  await putBuffer(key, body, kind.type);
  const before = b.guest.headshotKey;
  await GuestBooking.updateOne({ _id: b._id }, { $set: { 'guest.headshotKey': key, 'guest.headshotType': kind.type } });
  if (before && before.startsWith(PREFIX)) await deleteObject(before).catch(() => false);
  return { ok: true, value: true };
}

export async function readHeadshot(b: Pick<IGuestBooking, 'guest'>): Promise<{ bytes: Buffer; type: string } | null> {
  const key = b.guest.headshotKey;
  if (!key || !key.startsWith(PREFIX)) return null;
  const bytes = await getSmallObject(key, MAX_HEADSHOT_BYTES + 1024);
  return bytes ? { bytes, type: b.guest.headshotType || 'image/jpeg' } : null;
}

export const headshotPrefix = PREFIX;
