import { randomUUID } from 'crypto';
import { getSmallObject, putBuffer } from './r2Service';
import { KEY_PREFIX } from './setupAssets';
import { FONT_MIME, MAX_FONT_BYTES, sniffFont, type FontExt } from '../utils/fontFiles';

export { familyFrom, MAX_FONT_BYTES } from '../utils/fontFiles';

/**
 * A brand kit's own font files. The type is decided by the file's first
 * bytes (the font's signature), never its name or the browser's word for it:
 * WOFF2 `wOF2`, WOFF `wOFF`, OpenType with CFF `OTTO`, TrueType 0x00010000
 * or `true`. Collections (`ttcf`) and anything else are refused, so a script
 * or a picture can never be stored as a font. Files are stored as
 * `f-<uuid>.<ext>` beside scene media. Browsers load a font from another
 * origin only with CORS, so fonts are served by the API itself (fontFile),
 * not by a redirect to storage.
 */

export type StoredFont = { ok: true; url: string } | { ok: false; status: number; message: string };

export async function storeFont(buffer: Buffer): Promise<StoredFont> {
  if (buffer.length > MAX_FONT_BYTES) return { ok: false, status: 413, message: 'Font files can be up to 2 MB.' };
  const ext = sniffFont(buffer.subarray(0, 12));
  if (!ext) return { ok: false, status: 400, message: 'Use a WOFF2, WOFF, TTF or OTF font file.' };
  const file = `f-${randomUUID()}.${ext}`;
  await putBuffer(`${KEY_PREFIX}${file}`, buffer, FONT_MIME[ext]);
  return { ok: true, url: `/api/setups/assets/${file}` };
}

/** A stored font's bytes and type by its served name (`f-<uuid>.<ext>`), or null. */
export async function fontFile(file: string): Promise<{ body: Buffer; type: string } | null> {
  const m = /^f-[0-9a-f-]{36}\.(woff2|woff|ttf|otf)$/.exec(file);
  if (!m) return null;
  const body = await getSmallObject(`${KEY_PREFIX}${file}`, MAX_FONT_BYTES);
  return body ? { body, type: FONT_MIME[m[1] as FontExt] } : null;
}
