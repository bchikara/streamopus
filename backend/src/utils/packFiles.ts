import { createHash } from 'crypto';
import { cleanSvg } from './svgClean';

/**
 * Types each file of an imported show pack by its content, never its name
 * alone (docs/THEME_PACKS.md 3.3). The name's extension must agree with the
 * content, so a picture cannot be served as code or code as a picture. Pure;
 * videos and sounds are probed afterwards by services/packs/importPack.ts.
 * Checked by utils/__checks__/pack-files.check.ts.
 */

export type PackFileKind = 'image' | 'video' | 'font' | 'audio' | 'code';
export interface TypedFile { path: string; kind: PackFileKind; mime: string; data: Buffer; bytes: number; sha256: string }
export type Typed = { ok: true; file: TypedFile } | { ok: false; message: string };

const EXT_MIME: Record<string, { kind: PackFileKind; mime: string }> = {
  png: { kind: 'image', mime: 'image/png' }, jpg: { kind: 'image', mime: 'image/jpeg' }, jpeg: { kind: 'image', mime: 'image/jpeg' },
  gif: { kind: 'image', mime: 'image/gif' }, webp: { kind: 'image', mime: 'image/webp' }, svg: { kind: 'image', mime: 'image/svg+xml' },
  webm: { kind: 'video', mime: 'video/webm' }, mp4: { kind: 'video', mime: 'video/mp4' },
  woff2: { kind: 'font', mime: 'font/woff2' }, woff: { kind: 'font', mime: 'font/woff' },
  mp3: { kind: 'audio', mime: 'audio/mpeg' }, ogg: { kind: 'audio', mime: 'audio/ogg' }, wav: { kind: 'audio', mime: 'audio/wav' }, m4a: { kind: 'audio', mime: 'audio/mp4' },
  js: { kind: 'code', mime: 'text/javascript; charset=utf-8' }, mjs: { kind: 'code', mime: 'text/javascript; charset=utf-8' },
  css: { kind: 'code', mime: 'text/css; charset=utf-8' }, json: { kind: 'code', mime: 'application/json; charset=utf-8' },
  // Pack HTML is kept as data only: the pack origin serves it as text/plain (services/packs/origin.ts).
  html: { kind: 'code', mime: 'text/plain; charset=utf-8' },
};

export const extOf = (p: string): string => (/\.([a-z0-9]+)$/i.exec(p)?.[1] ?? '').toLowerCase();
const ascii = (b: Buffer, from: number, to: number) => b.subarray(from, to).toString('latin1');

/** Pictures and videos by their first bytes (the same signatures as services/setupAssets.ts sniffAsset). */
function sniffMedia(head: Buffer): { kind: 'image' | 'video'; ext: string } | null {
  if (head.length < 12) return null;
  if (head[0] === 0x89 && ascii(head, 1, 4) === 'PNG') return { kind: 'image', ext: 'png' };
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { kind: 'image', ext: 'jpg' };
  if (ascii(head, 0, 4) === 'GIF8') return { kind: 'image', ext: 'gif' };
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP') return { kind: 'image', ext: 'webp' };
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return { kind: 'video', ext: 'webm' };
  if (ascii(head, 4, 8) === 'ftyp' && !/^(M4A |M4B |M4P |qt  )$/.test(ascii(head, 8, 12))) return { kind: 'video', ext: 'mp4' };
  return null;
}

/** Archives and executables, which a pack may never carry, whatever they are named. */
export function forbiddenContent(b: Buffer): string | null {
  if (b.length >= 4 && ascii(b, 0, 4) === 'PK\u0003\u0004') return 'an archive inside the pack';
  if (b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b) return 'an archive inside the pack';
  if (b.length >= 6 && b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf && b[4] === 0x27 && b[5] === 0x1c) return 'an archive inside the pack';
  if (b.length >= 4 && ascii(b, 0, 4) === 'Rar!') return 'an archive inside the pack';
  if (b.length >= 3 && ascii(b, 0, 3) === 'BZh') return 'an archive inside the pack';
  if (b.length >= 6 && b[0] === 0xfd && ascii(b, 1, 6) === '7zXZ\u0000') return 'an archive inside the pack';
  if (b.length >= 262 && ascii(b, 257, 262) === 'ustar') return 'an archive inside the pack';
  if (b.length >= 2 && ascii(b, 0, 2) === 'MZ') return 'a program';
  if (b.length >= 4 && b[0] === 0x7f && ascii(b, 1, 4) === 'ELF') return 'a program';
  if (b.length >= 4 && [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(b.readUInt32BE(0))) return 'a program';
  if (b.length >= 4 && ascii(b, 0, 4) === '\u0000asm') return 'a program';
  return null;
}

function textOf(b: Buffer): string | null {
  if (b.includes(0)) return null;
  const s = b.toString('utf8');
  return Buffer.from(s, 'utf8').equals(b) ? s.replace(/^\uFEFF/, '') : null;
}

function contentMatches(path: string, ext: string, kind: PackFileKind, data: Buffer): Buffer | string {
  const head = data.subarray(0, 512);
  if (kind === 'font') {
    const sig = ascii(data, 0, 4);
    if ((ext === 'woff2' && sig === 'wOF2') || (ext === 'woff' && sig === 'wOFF')) return data;
    return `${path} is not a ${ext.toUpperCase()} font`;
  }
  if (kind === 'image') {
    if (ext === 'svg') {
      const text = textOf(data);
      const clean = text ? cleanSvg(text) : null;
      return clean ? Buffer.from(clean, 'utf8') : `${path} is not an SVG picture Cue can read`;
    }
    const s = sniffMedia(head);
    const want = ext === 'jpeg' ? 'jpg' : ext;
    return s?.kind === 'image' && s.ext === want ? data : `${path} is not a ${ext.toUpperCase()} picture`;
  }
  if (kind === 'video') {
    const s = sniffMedia(head);
    return s?.kind === 'video' && s.ext === ext ? data : `${path} is not a video`;
  }
  // Sounds are probed afterwards (services/packs/importPack.ts checkSound); here only that it is no picture or video.
  if (kind === 'audio') return sniffMedia(head) === null || ext === 'm4a' ? data : `${path} is not a sound`;
  const text = textOf(data);
  if (text === null) return `${path} is not a text file`;
  if (ext === 'json') { try { JSON.parse(text); } catch { return `${path} is not valid JSON`; } }
  if (/^\s*(\x89PNG|GIF8|%PDF)/.test(text)) return `${path} is not code`;
  return Buffer.from(text, 'utf8');
}

/** One file checked and typed (SVG re-serialised); a refusal says why in one line with the file name. */
export function typePackFile(path: string, data: Buffer): Typed {
  const ext = extOf(path);
  if (ext === 'map') return { ok: false, message: `${path} is a source map, which packs leave out` };
  const forbidden = forbiddenContent(data.subarray(0, 512));
  if (forbidden) return { ok: false, message: `${path} is ${forbidden}, which packs may not carry` };
  const type = EXT_MIME[ext];
  if (!type) return { ok: false, message: `${path} is a kind of file packs cannot carry (.${ext || 'no extension'})` };
  const out = contentMatches(path, ext, type.kind, data);
  if (typeof out === 'string') return { ok: false, message: out };
  return { ok: true, file: { path, kind: type.kind, mime: type.mime, data: out, bytes: out.length, sha256: createHash('sha256').update(out).digest('hex') } };
}
