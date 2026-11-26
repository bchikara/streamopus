import { HELVETICA, HELVETICA_BOLD, textWidth, type FontName } from './fontMetrics';
import type { PdfImage } from './pdfImage';

/**
 * A small one-page PDF writer (PDF 1.4, ISO 32000-1 sections 7.5, 8 and 9),
 * no dependency. Ported from the whiteboard export's writer
 * (frontend/lib/stage/pdfWriter.ts on the whiteboard branch) and grown to
 * draw text in the three built-in Helvetica faces (WinAnsi, so no font file
 * is embedded), filled and stroked rectangles and lines, and pictures (JPEG
 * as DCTDecode, PNG as FlateDecode with an alpha SMask). Coordinates are in
 * points from the TOP-left; the writer flips them. Text is written as hex
 * strings, so nothing a person typed can break out of a string or the
 * content stream. Pure: checked by services/__checks__/certificates.check.ts.
 */

export type Rgb = [number, number, number];
export type Align = 'left' | 'center' | 'right';

const FONT_KEY: Record<FontName, string> = { 'Helvetica': 'F1', 'Helvetica-Bold': 'F2', 'Helvetica-Oblique': 'F3' };

/** Unicode -> WinAnsi (cp1252) for the characters outside Latin-1 that people actually type. */
const WIN_ANSI_EXTRA: Record<number, number> = {
  0x2013: 0x96, 0x2014: 0x97, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94,
  0x2022: 0x95, 0x2026: 0x85, 0x20ac: 0x80, 0x2122: 0x99, 0x0152: 0x8c, 0x0153: 0x9c, 0x0160: 0x8a, 0x0161: 0x9a, 0x017d: 0x8e, 0x017e: 0x9e, 0x0178: 0x9f,
};

/** The bytes of a string in WinAnsi; anything it cannot show becomes "?". */
export function winAnsi(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 63;
    if (c >= 32 && c <= 126) out.push(c);
    else if (c >= 160 && c <= 255) out.push(c);
    else if (WIN_ANSI_EXTRA[c]) out.push(WIN_ANSI_EXTRA[c]);
    else if (c === 9) out.push(32);
    else out.push(63);
  }
  return out;
}

const hexText = (s: string): string => `<${winAnsi(s).map((b) => b.toString(16).padStart(2, '0')).join('')}>`;
const n = (v: number): string => (Math.round(v * 100) / 100).toString();
const rgb = (c: Rgb): string => c.map((x) => n(Math.min(1, Math.max(0, x)))).join(' ');

/** "#C7F000" -> [r, g, b] in 0..1; anything else -> black. */
export function hexColor(hex: string): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0, 0, 0];
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255) as Rgb;
}

/** Splits text into lines that fit `maxWidth` points; keeps the author's line breaks. */
export function wrapText(text: string, font: FontName, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let cur = '';
    for (const word of para.split(/ +/).filter(Boolean)) {
      const next = cur ? `${cur} ${word}` : word;
      if (!cur || textWidth(next, font, size) <= maxWidth) { cur = next; continue; }
      lines.push(cur);
      cur = word;
    }
    lines.push(cur);
  }
  return lines;
}

export class PdfCanvas {
  private ops: string[] = [];
  private images: PdfImage[] = [];

  constructor(readonly width: number, readonly height: number) {}

  rect(x: number, y: number, w: number, h: number, o: { fill?: Rgb; stroke?: Rgb; lineWidth?: number }): void {
    const parts = ['q'];
    if (o.fill) parts.push(`${rgb(o.fill)} rg`);
    if (o.stroke) parts.push(`${rgb(o.stroke)} RG ${n(o.lineWidth ?? 1)} w`);
    parts.push(`${n(x)} ${n(this.height - y - h)} ${n(w)} ${n(h)} re ${o.fill && o.stroke ? 'B' : o.fill ? 'f' : 'S'} Q`);
    this.ops.push(parts.join(' '));
  }

  line(x1: number, y1: number, x2: number, y2: number, color: Rgb, width = 1): void {
    this.ops.push(`q ${rgb(color)} RG ${n(width)} w ${n(x1)} ${n(this.height - y1)} m ${n(x2)} ${n(this.height - y2)} l S Q`);
  }

  /** One line of text with its baseline at `y`. */
  text(s: string, x: number, y: number, o: { font?: FontName; size: number; color?: Rgb; align?: Align }): void {
    const font = o.font ?? HELVETICA;
    const w = textWidth(s, font, o.size);
    const left = o.align === 'center' ? x - w / 2 : o.align === 'right' ? x - w : x;
    this.ops.push(`BT /${FONT_KEY[font]} ${n(o.size)} Tf ${rgb(o.color ?? [0, 0, 0])} rg ${n(left)} ${n(this.height - y)} Td ${hexText(s)} Tj ET`);
  }

  /** Wrapped text from `y` (first baseline) down; returns the baseline after the last line. */
  paragraph(s: string, x: number, y: number, o: { font?: FontName; size: number; color?: Rgb; align?: Align; maxWidth: number; leading?: number; maxLines?: number }): number {
    const font = o.font ?? HELVETICA;
    const lead = o.leading ?? o.size * 1.4;
    const lines = wrapText(s, font, o.size, o.maxWidth).slice(0, o.maxLines ?? 12);
    lines.forEach((l, i) => this.text(l, x, y + i * lead, { ...o, font }));
    return y + lines.length * lead;
  }

  /** Draws a picture into the box, keeping its shape, centred in the box. */
  image(img: PdfImage, x: number, y: number, boxW: number, boxH: number): void {
    const scale = Math.min(boxW / img.width, boxH / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    const left = x + (boxW - w) / 2;
    const top = y + (boxH - h) / 2;
    this.images.push(img);
    this.ops.push(`q ${n(w)} 0 0 ${n(h)} ${n(left)} ${n(this.height - top - h)} cm /Im${this.images.length - 1} Do Q`);
  }

  toPdf(meta: { title?: string } = {}): Buffer {
    return writePdf(this.width, this.height, this.ops.join('\n'), this.images, meta.title ?? '');
  }
}

class Bytes {
  private parts: Buffer[] = [];
  length = 0;
  add(x: string | Buffer): void {
    const b = typeof x === 'string' ? Buffer.from(x, 'latin1') : x;
    this.parts.push(b);
    this.length += b.length;
  }
  join(): Buffer { return Buffer.concat(this.parts); }
}

const pad10 = (v: number): string => String(v).padStart(10, '0');

function imageDict(img: PdfImage, smaskRef: number | null): string {
  const parms = img.decodeParms ? ` /DecodeParms ${img.decodeParms}` : '';
  const mask = smaskRef ? ` /SMask ${smaskRef} 0 R` : '';
  return `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /${img.colorSpace} /BitsPerComponent 8 /Filter /${img.filter}${parms}${mask} /Length ${img.data.length} >>`;
}

/** Objects: 1 catalog, 2 page tree, 3 page, 4 content, 5-7 fonts, 8 info, then each picture (and its alpha mask). */
function writePdf(width: number, height: number, content: string, images: PdfImage[], title: string): Buffer {
  const out = new Bytes();
  const offsets: number[] = [];
  out.add('%PDF-1.4\n');
  out.add(Buffer.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const obj = (num: number, body: Array<string | Buffer>): void => {
    offsets[num] = out.length;
    out.add(`${num} 0 obj\n`);
    body.forEach((b) => out.add(b));
    out.add('\nendobj\n');
  };
  const refs: Array<{ img: number; mask: number | null }> = [];
  let next = 9;
  for (const img of images) { const r = { img: next++, mask: img.smask ? next++ : null }; refs.push(r); }
  const xobjects = refs.map((r, i) => `/Im${i} ${r.img} 0 R`).join(' ');
  const fonts = Object.values(FONT_KEY).map((key, i) => `/${key} ${5 + i} 0 R`).join(' ');
  obj(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  obj(2, ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>']);
  obj(3, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(width)} ${n(height)}] /Resources << /Font << ${fonts} >> /XObject << ${xobjects} >> >> /Contents 4 0 R >>`]);
  const stream = Buffer.from(content, 'latin1');
  obj(4, [`<< /Length ${stream.length} >>\nstream\n`, stream, '\nendstream']);
  Object.keys(FONT_KEY).forEach((name, i) => obj(5 + i, [`<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`]));
  obj(8, [`<< /Title ${hexText(title)} /Producer (Cue) >>`]);
  images.forEach((img, i) => {
    const r = refs[i];
    obj(r.img, [`${imageDict(img, r.mask)}\nstream\n`, img.data, '\nendstream']);
    if (img.smask && r.mask) obj(r.mask, [`${imageDict(img.smask, null)}\nstream\n`, img.smask.data, '\nendstream']);
  });
  const count = next;
  const xref = out.length;
  out.add(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let i = 1; i < count; i++) out.add(`${pad10(offsets[i])} 00000 n \n`);
  out.add(`trailer\n<< /Size ${count} /Root 1 0 R /Info 8 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return out.join();
}

export { HELVETICA, HELVETICA_BOLD };
