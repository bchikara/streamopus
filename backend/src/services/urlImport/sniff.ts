/**
 * Is a download a recording, judged from its Content-Type and first bytes
 * before the rest is fetched? A web page (a share page, a sign-in wall, a
 * "file too large to scan" notice) is stopped at once with a plain reason.
 * The file is read again with ffprobe once it is in (services/media/admit.ts),
 * which has the final word. Pure; checked by __checks__/url-classify.check.ts.
 */

export type Magic = 'mp4' | 'webm' | 'mp3' | 'wav' | 'ogg' | 'flac' | 'aac' | 'html' | 'unknown';

const ascii = (b: Uint8Array, from: number, len: number): string => String.fromCharCode(...b.subarray(from, from + len));

export function sniffMagic(b: Uint8Array): Magic {
  if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp') return 'mp4';
  // Old QuickTime files can start with other top-level boxes.
  if (b.length >= 8 && ['moov', 'mdat', 'wide', 'free', 'skip'].includes(ascii(b, 4, 4))) return 'mp4';
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WAVE') return 'wav';
  if (b.length >= 4 && ascii(b, 0, 4) === 'OggS') return 'ogg';
  if (b.length >= 4 && ascii(b, 0, 4) === 'fLaC') return 'flac';
  if (b.length >= 3 && ascii(b, 0, 3) === 'ID3') return 'mp3';
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return 'aac';
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'mp3';
  const head = ascii(b, 0, Math.min(b.length, 512)).replace(/^﻿/, '').trimStart().toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<head') || head.startsWith('<?xml') || head.startsWith('<!--')) return 'html';
  return 'unknown';
}

export type ContentKind = 'media' | 'page' | 'other' | 'unknown';

export function contentKind(contentType: string | undefined): ContentKind {
  const t = (contentType ?? '').split(';')[0].trim().toLowerCase();
  if (!t || t === 'application/octet-stream' || t === 'binary/octet-stream' || t === 'application/force-download' || t === 'application/download') return 'unknown';
  if (t.startsWith('video/') || t.startsWith('audio/') || t === 'application/mp4' || t === 'application/ogg' || t === 'application/x-matroska') return 'media';
  if (t === 'text/html' || t === 'application/xhtml+xml') return 'page';
  return 'other';
}

export const PAGE_NOT_FILE = 'That link opens a web page, not the file itself. Use the site\'s direct download link (on Google Drive, the file must be shared with anyone who has the link; large Drive files need downloading first).';
export const NOT_A_RECORDING = 'That link is not a video or audio file. Cue imports video (MP4, MOV, WebM) and audio (MP3, WAV, M4A).';

/** Null when the download may go on, else the reason in plain words. */
export function judgeStart(contentType: string | undefined, first: Uint8Array): string | null {
  const kind = contentKind(contentType);
  const magic = sniffMagic(first);
  if (magic === 'html' || (kind === 'page' && magic === 'unknown')) return PAGE_NOT_FILE;
  if (magic !== 'unknown') return null;
  // Containers with no clear signature (MPEG-TS, AVI...) still pass when the server says media; ffprobe decides.
  return kind === 'media' || kind === 'unknown' ? null : NOT_A_RECORDING;
}
