import { NOTE_CHARS, NOTE_FILL, NOTE_SIZE, NOTE_TEXT_SIZE, PAGE_H, PAGE_W, isShape, isStroke, wrapLines, type Item, type Page, type ShapeItem } from './whiteboardDoc';
import type { PdfImage } from './pdfWriter';

/**
 * The whiteboard drawn into a canvas, for the PNG and PDF downloads (studio
 * and Library). Same geometry as the on-screen board (components/stage/BoardView.tsx):
 * page units, white page, highlighter at 35%, notes wrapped at NOTE_CHARS.
 */

export const HL_ALPHA = 0.35;
const FONT = 'Inter, system-ui, sans-serif';

/** Where an arrow's head points: two short wings back from the tip. */
export function arrowHead(x1: number, y1: number, x2: number, y2: number, w: number): number[] {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const len = Math.max(14, w * 4);
  const wing = (a: number) => [x2 - len * Math.cos(ang + a), y2 - len * Math.sin(ang + a)];
  return [...wing(Math.PI / 7), x2, y2, ...wing(-Math.PI / 7)];
}

function strokePath(ctx: CanvasRenderingContext2D, pts: number[]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  if (pts.length === 2) ctx.lineTo(pts[0] + 0.01, pts[1]);
  for (let i = 2; i + 1 < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  ctx.stroke();
}

function drawShape(ctx: CanvasRenderingContext2D, it: ShapeItem): void {
  ctx.beginPath();
  if (it.k === 'rect') ctx.rect(Math.min(it.x1, it.x2), Math.min(it.y1, it.y2), Math.abs(it.x2 - it.x1), Math.abs(it.y2 - it.y1));
  else if (it.k === 'ellipse') ctx.ellipse((it.x1 + it.x2) / 2, (it.y1 + it.y2) / 2, Math.abs(it.x2 - it.x1) / 2, Math.abs(it.y2 - it.y1) / 2, 0, 0, Math.PI * 2);
  else {
    ctx.moveTo(it.x1, it.y1);
    ctx.lineTo(it.x2, it.y2);
    if (it.k === 'arrow') {
      const h = arrowHead(it.x1, it.y1, it.x2, it.y2, it.w);
      ctx.moveTo(h[0], h[1]); ctx.lineTo(h[2], h[3]); ctx.lineTo(h[4], h[5]);
    }
  }
  ctx.stroke();
}

function drawItem(ctx: CanvasRenderingContext2D, it: Item): void {
  ctx.save();
  ctx.strokeStyle = it.c;
  ctx.fillStyle = it.c;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (isStroke(it)) {
    ctx.lineWidth = it.w;
    if (it.k === 'hl') ctx.globalAlpha = HL_ALPHA;
    strokePath(ctx, it.pts);
  } else if (isShape(it)) {
    ctx.lineWidth = it.w;
    drawShape(ctx, it);
  } else if (it.k === 'text') {
    ctx.font = `600 ${it.s}px ${FONT}`;
    ctx.textBaseline = 'top';
    it.text.split('\n').forEach((line, i) => ctx.fillText(line, it.x, it.y + i * it.s * 1.25));
  } else {
    ctx.fillStyle = NOTE_FILL;
    ctx.shadowColor = 'rgba(0,0,0,0.18)';
    ctx.shadowOffsetY = 4;
    ctx.fillRect(it.x, it.y, NOTE_SIZE, NOTE_SIZE);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#000000';
    ctx.font = `500 ${NOTE_TEXT_SIZE}px ${FONT}`;
    ctx.textBaseline = 'top';
    wrapLines(it.text, NOTE_CHARS).slice(0, 7).forEach((line, i) => ctx.fillText(line, it.x + 16, it.y + 16 + i * NOTE_TEXT_SIZE * 1.25));
  }
  ctx.restore();
}

/** One page on a white canvas `scale` times the page size. */
export function pageCanvas(page: Page, scale = 1): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(PAGE_W * scale);
  canvas.height = Math.round(PAGE_H * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  page.items.forEach((it) => drawItem(ctx, it));
  return canvas;
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not draw the page'))), type, quality));

function save(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2_000);
}

/** The page as a PNG download. */
export async function downloadPng(page: Page, name: string): Promise<void> {
  save(await toBlob(pageCanvas(page, 1.2), 'image/png'), name);
}

/** Every page as one PDF, a page each (pictures as JPEG, drawn here; lib/stage/pdfWriter.ts writes the file). */
export async function downloadPdf(pages: Page[], name: string): Promise<void> {
  const images: PdfImage[] = [];
  for (const page of pages) {
    const canvas = pageCanvas(page, 1.2);
    const blob = await toBlob(canvas, 'image/jpeg', 0.92);
    images.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height });
  }
  // The PDF writer is fetched only when someone downloads a PDF.
  const { buildPdf } = await import('./pdfWriter');
  const bytes = buildPdf(images);
  save(new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' }), name);
}
