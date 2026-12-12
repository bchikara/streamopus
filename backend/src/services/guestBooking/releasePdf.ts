import { PdfCanvas, hexColor, wrapText, type Rgb } from '../../utils/pdf/pdfDoc';
import { HELVETICA, HELVETICA_BOLD } from '../../utils/pdf/fontMetrics';
import type { IReleaseSignature } from '../../models/ReleaseSignature';

/**
 * A signed release as a one-page US Letter PDF: the exact text signed (shrunk
 * to fit, down to 6.5 pt; the text is capped at 6,000 characters so it always
 * fits), then the signature block: typed name, time in UTC, country, version,
 * SHA-256 of the text and the booking reference. Drawn by the dependency-free
 * writer in utils/pdf (hex strings, so nothing typed can break the file). Pure.
 */

const W = 612;
const H = 792;
const M = 54;
const GREY: Rgb = hexColor('#4A4E55');
const BLACK: Rgb = [0, 0, 0];

export interface ReleasePdfInput {
  sig: Pick<IReleaseSignature, 'formName' | 'version' | 'text' | 'textSha256' | 'signedName' | 'guestEmail' | 'signedAt' | 'country' | 'via' | 'bookingId'>;
  show: string;
  host: string;
  /** False for a booking-form signature whose email the guest never confirmed through the emailed link. */
  verified: boolean;
}

const VIA: Record<IReleaseSignature['via'], string> = { booking: 'the booking page', link: 'their booking link', greenroom: 'the green room' };

/** The largest size whose wrapped text fits the height. */
function fitBody(text: string, height: number): { size: number; lines: string[] } {
  for (let size = 10.5; size > 6.5; size -= 0.5) {
    const lines = wrapText(text, HELVETICA, size, W - 2 * M);
    if (lines.length * size * 1.35 <= height) return { size, lines };
  }
  return { size: 6.5, lines: wrapText(text, HELVETICA, 6.5, W - 2 * M) };
}

export function releasePdf(o: ReleasePdfInput): Buffer {
  const c = new PdfCanvas(W, H);
  c.rect(0, 0, W, 8, { fill: hexColor('#C7F000') });
  c.text(o.sig.formName, M, M + 10, { font: HELVETICA_BOLD, size: 18 });
  c.text(`${o.show}, hosted by ${o.host}. Version ${o.sig.version}.`, M, M + 30, { size: 10, color: GREY });
  const top = M + 54;
  const footerH = 150;
  const body = fitBody(o.sig.text, H - top - footerH - M);
  body.lines.forEach((l, i) => c.text(l, M, top + i * body.size * 1.35, { size: body.size, color: BLACK }));
  const y = H - M - footerH + 20;
  c.line(M, y - 14, W - M, y - 14, BLACK, 1);
  c.text(`Signed by: ${o.sig.signedName}`, M, y + 4, { font: HELVETICA_BOLD, size: 12 });
  const rows = [
    `Email: ${o.sig.guestEmail}${o.verified ? '' : ' (NOT VERIFIED: signed on the public booking form; the guest has not opened the emailed link)'}`,
    `Signed: ${o.sig.signedAt.toISOString().replace('T', ' ').slice(0, 19)} UTC, on ${VIA[o.sig.via]}`,
    `Country (as reported by the network): ${o.sig.country || 'not known'}`,
    `Release version ${o.sig.version}, text SHA-256: ${o.sig.textSha256}`,
    `Booking reference: ${String(o.sig.bookingId)}`,
  ];
  rows.forEach((r, i) => c.text(r, M, y + 24 + i * 15, { size: 9, color: GREY }));
  c.text('Signed electronically by typing a full name and agreeing. Recorded by Cue; the text above is exactly what was signed.', M, H - M + 8, { size: 7.5, color: GREY });
  return c.toPdf({ title: `${o.sig.formName}: ${o.sig.signedName}` });
}
