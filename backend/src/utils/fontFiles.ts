/**
 * Brand kit font files, the pure part (services/brandFonts.ts stores and
 * serves them): what a file's first bytes say it is, and a plain family name.
 * Checked by __checks__/brand-kit.check.ts.
 */

export type FontExt = 'woff2' | 'woff' | 'ttf' | 'otf';
export const MAX_FONT_BYTES = 2 * 1024 * 1024;
export const FONT_MIME: Record<FontExt, string> = { woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf' };

/** The font kind its first four bytes say, or null. */
export function sniffFont(head: Buffer): FontExt | null {
  if (head.length < 12) return null;
  const tag = head.subarray(0, 4).toString('latin1');
  if (tag === 'wOF2') return 'woff2';
  if (tag === 'wOFF') return 'woff';
  if (tag === 'OTTO') return 'otf';
  if (tag === 'true' || (head[0] === 0 && head[1] === 1 && head[2] === 0 && head[3] === 0)) return 'ttf';
  return null;
}

/** A plain family name from what the person typed, else from the file name ("Acme-Bold.woff2" -> "Acme Bold"). */
export function familyFrom(typed: unknown, fileName: string): string {
  const raw = typeof typed === 'string' && typed.trim() ? typed : fileName.replace(/\.[a-z0-9]+$/i, '');
  return raw.replace(/[^A-Za-z0-9 -]+/g, ' ').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
}

