/**
 * A minimal PDF writer for the whiteboard export (tracker web-whiteboard):
 * one page per JPEG, the picture filling the page. No dependency: the format
 * needed is small (PDF 1.4, ISO 32000-1 sections 7.5 and 8.9): a catalog, a
 * page tree, per page a page object, a content stream that paints the image
 * and the image itself as a DCTDecode XObject; then the cross-reference table
 * with every object's byte offset, and the trailer.
 * Pure: checked by lib/stage/__checks__/whiteboard.check.mjs.
 */

export interface PdfImage { jpeg: Uint8Array; width: number; height: number }

/** Page size in points for a picture: 960 pt wide (13.3 in), height by the picture's shape. */
export const PAGE_POINTS_W = 960;

const enc = new TextEncoder();

class Bytes {
  parts: Uint8Array[] = [];
  length = 0;
  add(x: string | Uint8Array): void {
    const b = typeof x === 'string' ? enc.encode(x) : x;
    this.parts.push(b);
    this.length += b.length;
  }
  join(): Uint8Array {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const p of this.parts) { out.set(p, at); at += p.length; }
    return out;
  }
}

const pad10 = (n: number): string => String(n).padStart(10, '0');

/** The PDF file for these pictures, in order. */
export function buildPdf(images: PdfImage[]): Uint8Array {
  const out = new Bytes();
  const offsets: number[] = [];
  // The second line's high bytes tell tools the file holds binary data.
  out.add('%PDF-1.4\n');
  out.add(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const obj = (n: number, body: Array<string | Uint8Array>): void => {
    offsets[n] = out.length;
    out.add(`${n} 0 obj\n`);
    body.forEach((b) => out.add(b));
    out.add('\nendobj\n');
  };
  // Objects: 1 catalog, 2 page tree, then per page i: page 3+3i, content 4+3i, image 5+3i.
  const kids = images.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  obj(2, [`<< /Type /Pages /Kids [${kids}] /Count ${images.length} >>`]);
  images.forEach((img, i) => {
    const w = PAGE_POINTS_W;
    const h = Math.round((PAGE_POINTS_W * img.height) / Math.max(1, img.width));
    const [page, content, image] = [3 + i * 3, 4 + i * 3, 5 + i * 3];
    obj(page, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${content} 0 R >>`]);
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    obj(content, [`<< /Length ${enc.encode(draw).length} >>\nstream\n`, draw, '\nendstream']);
    obj(image, [`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpeg.length} >>\nstream\n`, img.jpeg, '\nendstream']);
  });
  const count = 3 + images.length * 3;
  const xref = out.length;
  out.add(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let n = 1; n < count; n++) out.add(`${pad10(offsets[n])} 00000 n \n`);
  out.add(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return out.join();
}
