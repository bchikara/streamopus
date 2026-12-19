/**
 * Cover art checks, from the file's bytes (never its name or the browser's
 * type). Apple Podcasts: JPEG or PNG, RGB, square, at least 1400 x 1400 and
 * at most 3000 x 3000 pixels; 3000 x 3000 is what Apple recommends.
 * Pure (checked by __checks__/podcast-cover.check.ts).
 */

export const COVER_MIN = 1400;
export const COVER_MAX = 3000;
export const COVER_MAX_BYTES = 10 * 1024 * 1024;

export interface ImageInfo { type: 'image/jpeg' | 'image/png'; width: number; height: number }

function pngInfo(b: Buffer): ImageInfo | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 24 || !sig.every((v, i) => b[i] === v) || b.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { type: 'image/png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

/** Start-of-frame markers that carry the picture's size (baseline, progressive, lossless; not DHT/JPG/DAC). */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function jpegInfo(b: Buffer): ImageInfo | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
    const len = b.readUInt16BE(i + 2);
    if (len < 2) return null;
    if (SOF.has(marker)) return { type: 'image/jpeg', height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

/** The picture's type and size, or null when it is neither a JPEG nor a PNG. */
export function imageInfo(b: Buffer): ImageInfo | null {
  return pngInfo(b) ?? jpegInfo(b);
}

export type CoverColor = 'rgb' | 'gray' | 'cmyk' | 'palette' | 'unknown';

const PNG_COLOR: Record<number, CoverColor> = { 0: 'gray', 2: 'rgb', 3: 'palette', 4: 'gray', 6: 'rgb' };
const JPEG_COLOR: Record<number, CoverColor> = { 1: 'gray', 3: 'rgb', 4: 'cmyk' };

/**
 * The colour model from the bytes: PNG colour type (IHDR byte 25), JPEG
 * component count in the start-of-frame (3 = YCbCr/RGB, 4 = CMYK). Apple asks
 * for RGB; a CMYK or greyscale cover is the usual reason a feed is refused.
 * Needs only the file's first bytes (the header, or up to the frame marker).
 */
export function coverColor(b: Buffer): CoverColor {
  if (pngInfo(b)) return PNG_COLOR[b[25]] ?? 'unknown';
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return 'unknown';
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return 'unknown';
    const marker = b[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
    const len = b.readUInt16BE(i + 2);
    if (len < 2) return 'unknown';
    if (SOF.has(marker)) return JPEG_COLOR[b[i + 9]] ?? 'unknown';
    i += 2 + len;
  }
  return 'unknown';
}

export type CoverCheck = { ok: true; info: ImageInfo; recommended: boolean } | { ok: false; message: string };

/** Whether the bytes make a cover Apple accepts, with the reason in plain words when not. */
export function checkCover(b: Buffer): CoverCheck {
  if (b.length > COVER_MAX_BYTES) return { ok: false, message: 'The cover is larger than 10 MB. Save it smaller and try again.' };
  const info = imageInfo(b);
  if (!info) return { ok: false, message: 'The cover must be a JPG or PNG picture.' };
  if (info.width !== info.height) return { ok: false, message: `The cover must be square. This one is ${info.width} x ${info.height}.` };
  if (info.width < COVER_MIN) return { ok: false, message: `The cover is ${info.width} x ${info.height}. Podcast apps need at least ${COVER_MIN} x ${COVER_MIN}; ${COVER_MAX} x ${COVER_MAX} is best.` };
  if (info.width > COVER_MAX) return { ok: false, message: `The cover is ${info.width} x ${info.height}. Apple takes at most ${COVER_MAX} x ${COVER_MAX}.` };
  return { ok: true, info, recommended: info.width === COVER_MAX };
}
