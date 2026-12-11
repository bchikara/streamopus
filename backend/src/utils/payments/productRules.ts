import { TICKET_CURRENCIES, type TicketCurrency } from './ticketRules';

/**
 * Digital products and pay-per-view (Gumroad, Lemon Squeezy, Vimeo OTT):
 * the creator sets a one-time price on a file they upload (a preset pack,
 * a PDF, a full episode) or on a replay or edit export to watch. Buyers pay
 * on Stripe Checkout on the creator's own account and get their own link by
 * email, like member links. Files are handed out only as short-lived signed
 * links, a limited number of times per buyer. Pure, checked in
 * __checks__/product-rules.check.ts.
 */

export const PRODUCT_MIN_CENTS = 100;
export const PRODUCT_MAX_CENTS = 100_000;
export const PRODUCT_TITLE_MAX = 100;
export const PRODUCT_DESCRIPTION_MAX = 2_000;
export const MAX_LIVE_PRODUCTS = 50;
export const MAX_DOWNLOAD_CAP = 50;

export type ProductKind = 'file' | 'video';

export interface ProductInput {
  title: string;
  description: string;
  price: number;
  currency: TicketCurrency;
  /** Downloads per buyer (files only). */
  downloadCap: number;
}

const isCurrency = (v: unknown): v is TicketCurrency => typeof v === 'string' && (TICKET_CURRENCIES as readonly string[]).includes(v);
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(CONTROL, '').trim().slice(0, max) : '');

/**
 * A create or edit request: unknown keys refused, the price in whole cents
 * within limits. `sold` = someone has bought it, so the price and currency
 * stay what buyers paid (a refund must match the receipt).
 */
export function sanitizeProduct(input: unknown, prev: ProductInput | null, opts: { sold?: boolean; defaultCap: number }): ProductInput | string {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'Send the product as {title, description, price, currency, downloadCap}.';
  const b = input as Record<string, unknown>;
  const allowed = ['title', 'description', 'price', 'currency', 'downloadCap'];
  if (Object.keys(b).some((k) => !allowed.includes(k))) return `Only ${allowed.join(', ')} can be set.`;
  const title = b.title === undefined && prev ? prev.title : clean(b.title, PRODUCT_TITLE_MAX);
  if (!title) return 'Give it a title.';
  const description = b.description === undefined && prev ? prev.description : clean(b.description, PRODUCT_DESCRIPTION_MAX);
  if (opts.sold && ((b.price !== undefined && b.price !== prev?.price) || (b.currency !== undefined && b.currency !== prev?.currency))) {
    return 'Someone has bought this, so its price stays. Make a new product for a new price.';
  }
  const price = b.price === undefined && prev ? prev.price : b.price;
  if (typeof price !== 'number' || !Number.isInteger(price)) return 'Give the price in whole cents.';
  if (price < PRODUCT_MIN_CENTS || price > PRODUCT_MAX_CENTS) return `The price is between ${PRODUCT_MIN_CENTS / 100} and ${PRODUCT_MAX_CENTS / 100}.`;
  const currency = b.currency === undefined ? (prev?.currency ?? 'usd') : b.currency;
  if (!isCurrency(currency)) return `Currency must be one of ${TICKET_CURRENCIES.join(', ')}.`;
  const cap = b.downloadCap === undefined ? (prev?.downloadCap ?? opts.defaultCap) : b.downloadCap;
  if (typeof cap !== 'number' || !Number.isInteger(cap) || cap < 1 || cap > MAX_DOWNLOAD_CAP) return `Downloads per buyer is 1 to ${MAX_DOWNLOAD_CAP}.`;
  return { title, description, price, currency, downloadCap: cap };
}

/**
 * What a file is, judged from its first bytes and (only for plain-text
 * formats that have no signature) its name. Anything not on the list is
 * refused: executables, scripts, HTML and SVG never reach the bucket.
 */
export interface FileType { ext: string; contentType: string; label: string }

const ascii = (b: Uint8Array, from: number, len: number): string => String.fromCharCode(...b.subarray(from, from + len));

/** Plain-text preset and caption formats: no signature, so the name decides, and the bytes must be text. */
const TEXT_TYPES: Record<string, FileType> = {
  txt: { ext: 'txt', contentType: 'text/plain', label: 'Text' },
  csv: { ext: 'csv', contentType: 'text/csv', label: 'CSV' },
  srt: { ext: 'srt', contentType: 'application/x-subrip', label: 'Captions' },
  vtt: { ext: 'vtt', contentType: 'text/vtt', label: 'Captions' },
  cube: { ext: 'cube', contentType: 'application/octet-stream', label: 'LUT' },
  xmp: { ext: 'xmp', contentType: 'application/octet-stream', label: 'Preset' },
  lrtemplate: { ext: 'lrtemplate', contentType: 'application/octet-stream', label: 'Preset' },
  md: { ext: 'md', contentType: 'text/plain', label: 'Text' },
};

function looksLikeText(b: Uint8Array): boolean {
  if (!b.length) return false;
  for (const c of b) if (c === 0 || (c < 9) || (c > 13 && c < 32 && c !== 27)) return false;
  const head = ascii(b, 0, Math.min(b.length, 256)).trimStart().toLowerCase();
  // A page or an image in disguise is never a preset.
  return !['<!doctype', '<html', '<svg', '<script', '<?xml-stylesheet'].some((x) => head.startsWith(x));
}

function bySignature(b: Uint8Array): FileType | null {
  if (b.length >= 5 && ascii(b, 0, 5) === '%PDF-') return { ext: 'pdf', contentType: 'application/pdf', label: 'PDF' };
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return { ext: 'zip', contentType: 'application/zip', label: 'ZIP' };
  if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp') {
    const brand = ascii(b, 8, 4);
    if (brand.startsWith('M4A') || brand.startsWith('M4B')) return { ext: 'm4a', contentType: 'audio/mp4', label: 'Audio' };
    if (brand === 'qt  ') return { ext: 'mov', contentType: 'video/quicktime', label: 'Video' };
    return { ext: 'mp4', contentType: 'video/mp4', label: 'Video' };
  }
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { ext: 'webm', contentType: 'video/webm', label: 'Video' };
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WAVE') return { ext: 'wav', contentType: 'audio/wav', label: 'Audio' };
  if (b.length >= 4 && ascii(b, 0, 4) === 'fLaC') return { ext: 'flac', contentType: 'audio/flac', label: 'Audio' };
  if (b.length >= 4 && ascii(b, 0, 4) === 'OggS') return { ext: 'ogg', contentType: 'audio/ogg', label: 'Audio' };
  if (b.length >= 3 && ascii(b, 0, 3) === 'ID3') return { ext: 'mp3', contentType: 'audio/mpeg', label: 'Audio' };
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return { ext: 'mp3', contentType: 'audio/mpeg', label: 'Audio' };
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', contentType: 'image/jpeg', label: 'Image' };
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return { ext: 'png', contentType: 'image/png', label: 'Image' };
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return { ext: 'webp', contentType: 'image/webp', label: 'Image' };
  return null;
}

export function productFileType(first: Uint8Array, name: string): FileType | null {
  const sig = bySignature(first);
  if (sig) return sig;
  const ext = (name.split('.').pop() ?? '').toLowerCase();
  const text = name.includes('.') ? TEXT_TYPES[ext] : undefined;
  return text && looksLikeText(first) ? text : null;
}

export const ACCEPTED_FILES = 'PDF, ZIP, video (MP4, MOV, WebM), audio (MP3, WAV, M4A, FLAC, OGG), images (JPG, PNG, WebP), and preset or text files (XMP, LRTEMPLATE, CUBE, TXT, CSV, SRT, VTT, MD)';

/** A download name a browser will save safely: the product title plus the stored extension. */
export function downloadName(title: string, ext: string): string {
  const base = title.replace(/[^\w .-]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'download';
  return `${base}.${ext}`;
}

/** Downloads left for a buyer; never below zero. */
export const downloadsLeft = (p: { downloads: number; downloadCap: number }): number => Math.max(0, p.downloadCap - p.downloads);
