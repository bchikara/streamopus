import { addEccAndInterleave, alignmentPositions, bit, byteModeCodewords, dataCodewords, formatBits, MASKS, utf8, versionBits, type Ecc, type QrCode } from './qrEncode';

/**
 * Draws a QR code (qrEncode.ts has the codewords): finder, timing and
 * alignment patterns, format and version information, the data in its
 * zig-zag, then the mask with the lowest penalty. `encodeQr` is the one entry.
 */

class Grid {
  readonly modules: boolean[][];
  readonly fn: boolean[][];
  readonly size: number;
  constructor(size: number) {
    this.size = size;
    this.modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
    this.fn = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  }
  set(x: number, y: number, dark: boolean): void { this.modules[y][x] = dark; this.fn[y][x] = true; }
}

function drawFinder(g: Grid, cx: number, cy: number): void {
  for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
    const x = cx + dx;
    const y = cy + dy;
    const dist = Math.max(Math.abs(dx), Math.abs(dy));
    if (x >= 0 && x < g.size && y >= 0 && y < g.size) g.set(x, y, dist !== 2 && dist !== 4);
  }
}

export function drawFormat(g: { size: number; set: (x: number, y: number, d: boolean) => void }, ecc: Ecc, mask: number): void {
  const bits = formatBits(ecc, mask);
  for (let i = 0; i <= 5; i++) g.set(8, i, bit(bits, i));
  g.set(8, 7, bit(bits, 6));
  g.set(8, 8, bit(bits, 7));
  g.set(7, 8, bit(bits, 8));
  for (let i = 9; i < 15; i++) g.set(14 - i, 8, bit(bits, i));
  for (let i = 0; i < 8; i++) g.set(g.size - 1 - i, 8, bit(bits, i));
  for (let i = 8; i < 15; i++) g.set(8, g.size - 15 + i, bit(bits, i));
  g.set(8, g.size - 8, true);
}

function drawFunctionPatterns(g: Grid, ver: number, ecc: Ecc): void {
  for (let i = 0; i < g.size; i++) { g.set(6, i, i % 2 === 0); g.set(i, 6, i % 2 === 0); }
  drawFinder(g, 3, 3);
  drawFinder(g, g.size - 4, 3);
  drawFinder(g, 3, g.size - 4);
  const pos = alignmentPositions(ver);
  const n = pos.length;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) g.set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  drawFormat(g, ecc, 0);
  if (ver >= 7) {
    const bits = versionBits(ver);
    for (let i = 0; i < 18; i++) {
      const a = g.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      g.set(a, b, bit(bits, i));
      g.set(b, a, bit(bits, i));
    }
  }
}

/** Which modules are patterns rather than data, for a version (the check's own decoder reads with it). */
export function functionMap(version: number, ecc: Ecc): boolean[][] {
  const g = new Grid(version * 4 + 17);
  drawFunctionPatterns(g, version, ecc);
  return g.fn;
}

/** The order data modules are filled in: two-column strips from the right, alternately up and down, skipping column 6. */
export function dataOrder(size: number, isFunction: (x: number, y: number) => boolean): Array<[number, number]> {
  const order: Array<[number, number]> = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j;
      const upward = ((right + 1) & 2) === 0;
      const y = upward ? size - 1 - vert : vert;
      if (!isFunction(x, y)) order.push([x, y]);
    }
  }
  return order;
}

function drawCodewords(g: Grid, data: number[]): void {
  const order = dataOrder(g.size, (x, y) => g.fn[y][x]);
  order.forEach(([x, y], i) => { if (i < data.length * 8) g.modules[y][x] = bit(data[i >>> 3], 7 - (i & 7)); });
}

function applyMask(g: Grid, mask: number): void {
  const f = MASKS[mask];
  for (let y = 0; y < g.size; y++) for (let x = 0; x < g.size; x++) if (!g.fn[y][x] && f(x, y)) g.modules[y][x] = !g.modules[y][x];
}

/** The standard penalty (runs, 2x2 blocks, finder-like patterns, balance); lower is easier to read. */
export function penalty(m: boolean[][]): number {
  const size = m.length;
  let score = 0;
  const line = (get: (i: number) => boolean) => {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && get(i) === get(i - 1)) { run++; continue; }
      if (run >= 5) score += 3 + (run - 5);
      run = 1;
    }
    const s = Array.from({ length: size }, (_, i) => (get(i) ? '1' : '0')).join('');
    for (const p of ['10111010000', '00001011101']) for (let k = s.indexOf(p); k >= 0; k = s.indexOf(p, k + 1)) score += 40;
  };
  for (let y = 0; y < size; y++) line((x) => m[y][x]);
  for (let x = 0; x < size; x++) line((y) => m[y][x]);
  for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
    const c = m[y][x];
    if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) score += 3;
  }
  const dark = m.reduce((s, row) => s + row.filter(Boolean).length, 0);
  const total = size * size;
  score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return score;
}

/** The smallest version that holds the text at this level; throws when even version 40 cannot. */
export function versionFor(byteCount: number, ecc: Ecc): number {
  for (let ver = 1; ver <= 40; ver++) {
    const need = 4 + (ver <= 9 ? 8 : 16) + byteCount * 8;
    if (need <= dataCodewords(ver, ecc) * 8) return ver;
  }
  throw new Error('Text too long for a QR code');
}

export function encodeQr(text: string, ecc: Ecc = 'M', forceMask?: number): QrCode {
  const bytes = utf8(text);
  const version = versionFor(bytes.length, ecc);
  const codewords = addEccAndInterleave(byteModeCodewords(bytes, version, ecc), version, ecc);
  let best: { mask: number; modules: boolean[][]; score: number } | null = null;
  for (let mask = 0; mask < 8; mask++) {
    if (forceMask !== undefined && mask !== forceMask) continue;
    const g = new Grid(version * 4 + 17);
    drawFunctionPatterns(g, version, ecc);
    drawCodewords(g, codewords);
    applyMask(g, mask);
    drawFormat(g, ecc, mask);
    const score = penalty(g.modules);
    if (!best || score < best.score) best = { mask, modules: g.modules, score };
  }
  const chosen = best as { mask: number; modules: boolean[][] };
  return { version, size: version * 4 + 17, ecc, mask: chosen.mask, modules: chosen.modules };
}

/** An SVG path of the dark modules (one unit per module), for a crisp code at any size. */
export function qrPath(code: QrCode): string {
  const parts: string[] = [];
  code.modules.forEach((row, y) => row.forEach((dark, x) => { if (dark) parts.push(`M${x} ${y}h1v1h-1z`); }));
  return parts.join('');
}
