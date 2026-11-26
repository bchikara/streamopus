import { PdfCanvas, hexColor, type Rgb } from '../utils/pdf/pdfDoc';
import { HELVETICA_BOLD, HELVETICA_OBLIQUE, textWidth, type FontName } from '../utils/pdf/fontMetrics';
import type { PdfImage } from '../utils/pdf/pdfImage';
import { fillPlaceholders, type CertificateDesign, type Fill } from '../utils/certificateRules';
import { inkOn } from './webinarEmails';

/**
 * Draws one attendance certificate as a landscape PDF page (A4 or Letter) in
 * one of two layouts. Classic: centred, framed in the brand accent (the
 * conference/university diploma most certificate tools default to, Canva,
 * Accredible). Modern: an accent band on the left with the logo, text
 * left-aligned (Credly, Coursera). The host's logo and signature are drawn when
 * given. The verification code and address are always printed so anyone can
 * check it at /certificate/<code>. Pure: pictures come in already decoded.
 */

export interface CertificateInput {
  design: Pick<CertificateDesign, 'title' | 'body' | 'signName' | 'signTitle' | 'layout' | 'paper'>;
  fill: Fill;
  code: string;
  verifyUrl: string;
  issuer: string;
  accent: string;
  logo?: PdfImage | null;
  signature?: PdfImage | null;
}

export const PAPER: Record<CertificateDesign['paper'], { w: number; h: number }> = {
  a4: { w: 841.89, h: 595.28 },
  letter: { w: 792, h: 612 },
};

const BLACK: Rgb = [0, 0, 0];
const GREY: Rgb = hexColor('#4A4E55');

/** The largest size up to `max` (down to `min`) at which the text fits the width. */
function fitSize(s: string, font: FontName, max: number, min: number, width: number): number {
  let size = max;
  while (size > min && textWidth(s, font, size) > width) size -= 1;
  return size;
}

function signatureBlock(c: PdfCanvas, input: CertificateInput, x: number, y: number, align: 'left' | 'center'): void {
  const { signName, signTitle } = input.design;
  if (!signName && !signTitle && !input.signature) return;
  const w = 200;
  const left = align === 'center' ? x - w / 2 : x;
  if (input.signature) c.image(input.signature, left, y - 58, w, 52);
  c.line(left, y, left + w, y, BLACK, 1);
  const tx = align === 'center' ? x : left;
  if (signName) c.text(signName, tx, y + 17, { font: HELVETICA_BOLD, size: 12, align });
  if (signTitle) c.text(signTitle, tx, y + 32, { size: 11, color: GREY, align });
}

function footer(c: PdfCanvas, input: CertificateInput, left: number, right: number, y: number): void {
  c.text(`Issued by ${input.issuer}`, left, y, { size: 9, color: GREY });
  c.text(`Certificate ${input.code}`, right, y - 12, { font: HELVETICA_BOLD, size: 9, align: 'right' });
  c.text(`Verify at ${input.verifyUrl}`, right, y, { size: 8, color: GREY, align: 'right' });
}

function classic(c: PdfCanvas, input: CertificateInput): void {
  const { w, h } = { w: c.width, h: c.height };
  const accent = hexColor(input.accent);
  c.rect(20, 20, w - 40, h - 40, { stroke: accent, lineWidth: 8 });
  c.rect(34, 34, w - 68, h - 68, { stroke: BLACK, lineWidth: 1 });
  if (input.logo) c.image(input.logo, w / 2 - 80, 56, 160, 48);
  const title = input.design.title;
  c.text(title, w / 2, 150, { font: HELVETICA_BOLD, size: fitSize(title, HELVETICA_BOLD, 34, 18, w - 160), align: 'center' });
  c.text('Presented to', w / 2, 188, { font: HELVETICA_OBLIQUE, size: 13, color: GREY, align: 'center' });
  const name = input.fill.name;
  c.text(name, w / 2, 240, { font: HELVETICA_BOLD, size: fitSize(name, HELVETICA_BOLD, 40, 18, w - 200), align: 'center' });
  c.line(w / 2 - 170, 254, w / 2 + 170, 254, accent, 2);
  c.paragraph(fillPlaceholders(input.design.body, input.fill), w / 2, 288, { size: 14, align: 'center', maxWidth: w - 220, maxLines: 6 });
  signatureBlock(c, input, w / 2, h - 118, 'center');
  footer(c, input, 52, w - 52, h - 50);
}

function modern(c: PdfCanvas, input: CertificateInput): void {
  const { w, h } = { w: c.width, h: c.height };
  const band = Math.round(w * 0.24);
  const ink = hexColor(inkOn(input.accent));
  c.rect(0, 0, band, h, { fill: hexColor(input.accent) });
  if (input.logo) {
    c.rect(24, 32, band - 48, 70, { fill: [1, 1, 1] });
    c.image(input.logo, 32, 38, band - 64, 58);
  }
  c.text('ATTENDANCE', 28, h - 64, { font: HELVETICA_BOLD, size: 11, color: ink });
  c.text(input.fill.date, 28, h - 48, { size: 10, color: ink });
  const x = band + 48;
  const width = w - x - 48;
  const title = input.design.title;
  c.text(title, x, 104, { font: HELVETICA_BOLD, size: fitSize(title, HELVETICA_BOLD, 30, 16, width) });
  c.rect(x, 118, 56, 5, { fill: BLACK });
  c.text('This is presented to', x, 170, { size: 13, color: GREY });
  const name = input.fill.name;
  c.text(name, x, 218, { font: HELVETICA_BOLD, size: fitSize(name, HELVETICA_BOLD, 44, 18, width) });
  c.paragraph(fillPlaceholders(input.design.body, input.fill), x, 262, { size: 14, maxWidth: width, maxLines: 7 });
  signatureBlock(c, input, x, h - 118, 'left');
  footer(c, input, x, w - 48, h - 50);
}

export function certificatePdf(input: CertificateInput): Buffer {
  const paper = PAPER[input.design.paper] ?? PAPER.a4;
  const c = new PdfCanvas(paper.w, paper.h);
  if (input.design.layout === 'modern') modern(c, input); else classic(c, input);
  return c.toPdf({ title: `${input.design.title} - ${input.fill.name}` });
}
