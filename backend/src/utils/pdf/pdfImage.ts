import { deflateSync, inflateSync } from 'zlib';

/**
 * Pictures for the PDF writer (utils/pdf/pdfDoc.ts). JPEG goes in as it is
 * (DCTDecode; the size and colour channels read from its frame header). PNG is
 * decoded (8-bit, not interlaced: grey, RGB, grey+alpha, RGBA or palette),
 * its row filters undone, and written again as FlateDecode colour plus a
 * separate alpha mask (SMask), because a PDF image cannot carry alpha inside.
 * Anything else answers null and the certificate is drawn without it.
 */

export interface PdfImage {
  width: number;
  height: number;
  colorSpace: 'DeviceRGB' | 'DeviceGray';
  filter: 'DCTDecode' | 'FlateDecode';
  data: Buffer;
  decodeParms?: string;
  smask?: PdfImage;
}

/** Pictures larger than this many pixels are refused (a signature or logo never needs it). */
export const MAX_PIXELS = 4096 * 4096;

export function jpegImage(buf: Buffer): PdfImage | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const height = buf.readUInt16BE(i + 5);
      const width = buf.readUInt16BE(i + 7);
      const comps = buf[i + 9];
      if (comps !== 1 && comps !== 3) return null;
      if (!width || !height || width * height > MAX_PIXELS) return null;
      return { width, height, colorSpace: comps === 1 ? 'DeviceGray' : 'DeviceRGB', filter: 'DCTDecode', data: buf };
    }
    i += 2 + len;
  }
  return null;
}

interface PngHead { width: number; height: number; colorType: number; palette: Buffer | null; trns: Buffer | null; idat: Buffer }

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPng(buf: Buffer): PngHead | null {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) return null;
  let i = 8;
  let head: Omit<PngHead, 'idat' | 'palette' | 'trns'> | null = null;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  const idat: Buffer[] = [];
  while (i + 8 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString('latin1', i + 4, i + 8);
    const data = buf.subarray(i + 8, i + 8 + len);
    if (type === 'IHDR') {
      if (data[8] !== 8 || data[12] !== 0) return null;
      head = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), colorType: data[9] };
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    i += 12 + len;
  }
  if (!head || !idat.length || ![0, 2, 3, 4, 6].includes(head.colorType)) return null;
  if (!head.width || !head.height || head.width * head.height > MAX_PIXELS) return null;
  if (head.colorType === 3 && !palette) return null;
  return { ...head, palette, trns, idat: Buffer.concat(idat) };
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Undoes the PNG row filters (None, Sub, Up, Average, Paeth); null on a broken stream. */
export function unfilter(raw: Buffer, width: number, height: number, bpp: number): Buffer | null {
  const stride = width * bpp;
  if (raw.length < height * (stride + 1)) return null;
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[row + x - bpp] : 0;
      const b = y ? out[row - stride + x] : 0;
      const c = x >= bpp && y ? out[row - stride + x - bpp] : 0;
      const v = raw[src + x];
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? paeth(a, b, c) : -1;
      if (pred < 0) return null;
      out[row + x] = (v + pred) & 0xff;
    }
  }
  return out;
}

/** Splits decoded pixels into colour (RGB or grey) and alpha (or null when fully opaque). */
function split(px: Buffer, p: PngHead): { color: Buffer; alpha: Buffer | null; gray: boolean } {
  const count = p.width * p.height;
  const gray = p.colorType === 0 || p.colorType === 4;
  const color = Buffer.alloc(count * (gray ? 1 : 3));
  const alpha = Buffer.alloc(count, 255);
  let seeThrough = false;
  for (let i = 0; i < count; i++) {
    if (p.colorType === 3 && p.palette) {
      const k = px[i];
      p.palette.copy(color, i * 3, k * 3, k * 3 + 3);
      alpha[i] = p.trns && k < p.trns.length ? p.trns[k] : 255;
    } else if (p.colorType === 6) {
      px.copy(color, i * 3, i * 4, i * 4 + 3); alpha[i] = px[i * 4 + 3];
    } else if (p.colorType === 4) {
      color[i] = px[i * 2]; alpha[i] = px[i * 2 + 1];
    } else if (p.colorType === 2) px.copy(color, i * 3, i * 3, i * 3 + 3);
    else color[i] = px[i];
    if (alpha[i] !== 255) seeThrough = true;
  }
  return { color, alpha: seeThrough ? alpha : null, gray };
}

export function pngImage(buf: Buffer): PdfImage | null {
  const p = readPng(buf);
  if (!p) return null;
  let raw: Buffer;
  try { raw = inflateSync(p.idat); } catch { return null; }
  const px = unfilter(raw, p.width, p.height, CHANNELS[p.colorType]);
  if (!px) return null;
  const s = split(px, p);
  const smask: PdfImage | undefined = s.alpha
    ? { width: p.width, height: p.height, colorSpace: 'DeviceGray', filter: 'FlateDecode', data: deflateSync(s.alpha) }
    : undefined;
  return { width: p.width, height: p.height, colorSpace: s.gray ? 'DeviceGray' : 'DeviceRGB', filter: 'FlateDecode', data: deflateSync(s.color), ...(smask ? { smask } : {}) };
}

/** JPEG or PNG by content; null for anything else. */
export const pdfImageOf = (buf: Buffer): PdfImage | null => jpegImage(buf) ?? pngImage(buf);
