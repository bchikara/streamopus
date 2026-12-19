/**
 * Looks: a creative colour laid over a person's camera after their colour settings (picture.ts), as a 3D LUT.
 * A look is a built-in (Warm, Cool, Film, Mono, Punchy, Soft) or a .cube file the person imported, with an
 * Intensity (0..1) that mixes the look with the picture under it, as Premiere's Lumetri Creative look does.
 *
 * Order, per pixel, in the file's own sRGB values:
 *
 *   colour settings (curves, saturation; picture.ts) -> look (LUT, tetrahedral, mixed by its amount)
 *
 * Correction before the look, as Lumetri (Basic Correction, then Creative) and Resolve's usual node order do:
 * a LUT is made for a balanced, normally exposed picture, so white balance and exposure are fixed first and
 * the look then lands as its maker meant. Like the colour settings, it is drawn before a removed background is
 * composited, on the person and on the blur made from them, never on a chosen colour or image.
 *
 * The maths here decides the picture, and both sides draw it from the same numbers: backend/src/utils/looks.ts
 * is this file's twin (checked equal by backend services/export/__checks__/export-looks.check.ts). The export
 * writes the LUT, already mixed by its amount, as a .cube file for ffmpeg's lut3d (tetrahedral, the same
 * interpolation as `lutAt`); the preview runs the same LUT through a WebGL pass (components/tape/edit/background/
 * compositor.ts) with `lutAt` written in GLSL. Mixing with the picture under it is the same as mixing the LUT
 * with an identity LUT, because tetrahedral interpolation is linear in the LUT's values and reproduces an
 * identity LUT exactly.
 */

export interface LookRef {
  /** A built-in's id, or `lut:<id>` for a person's imported .cube file. */ id: string;
  /** Intensity, 0..1; absent means all of it. */ amount?: number;
}
/** A 3D LUT: `size`^3 entries of r, g, b (0..1), red changing fastest, then green, then blue (the .cube order). */
export interface Lut { size: number; data: Float32Array }

export const BUILTIN_LOOKS = [
  { id: 'warm', name: 'Warm' },
  { id: 'cool', name: 'Cool' },
  { id: 'film', name: 'Film' },
  { id: 'mono', name: 'Mono' },
  { id: 'punchy', name: 'Punchy' },
  { id: 'soft', name: 'Soft' },
] as const;
export type BuiltinLookId = (typeof BUILTIN_LOOKS)[number]['id'];

/** The built-ins' size (Resolve's and Premiere's usual 33-point cube). */
export const LOOK_SIZE = 33;
export const MIN_LUT_SIZE = 2;
/** Largest 3D cube accepted (65 is the largest size cameras and graders ship). */
export const MAX_LUT_SIZE = 65;
/** Largest 1D table accepted. */
export const MAX_LUT_1D = 65536;
/** A 65-point cube with long decimals is about 12 MB of text. */
export const MAX_CUBE_BYTES = 16 * 1024 * 1024;
export const LUT_ID = /^lut:[0-9a-f]{24}$/;

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export const isBuiltinLook = (id: string): id is BuiltinLookId => BUILTIN_LOOKS.some((l) => l.id === id);
export const lutIdOf = (fileId: string) => `lut:${fileId.toLowerCase()}`;
/** The imported file's id inside a look id, or null for a built-in. */
export const fileIdOf = (id: string): string | null => (LUT_ID.test(id) ? id.slice(4) : null);
export const amountOf = (look: LookRef | undefined): number => (look ? clamp01(look.amount ?? 1) : 0);

/** A look as stored: a known kind of id, its amount 0..1 rounded to 3 places and left out at 1. Null for anything else. */
export function cleanLook(v: unknown): LookRef | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const raw = v as Record<string, unknown>;
  const id = typeof raw.id === 'string' ? raw.id.toLowerCase() : '';
  if (!isBuiltinLook(id) && !LUT_ID.test(id)) return undefined;
  const out: LookRef = { id };
  if (typeof raw.amount === 'number' && Number.isFinite(raw.amount)) {
    const a = round3(clamp01(raw.amount));
    if (a !== 1) out.amount = a;
  }
  return out;
}

/* ------------------------------------------------------------ interpolation */

/**
 * The LUT at a colour (0..1), tetrahedral: ffmpeg lut3d's default (libavfilter/vf_lut3d.c interp_tetrahedral),
 * the same six tetrahedra and the same choice on ties, so the export and this agree to float precision.
 */
export function lutAt(lut: Lut, rgb: readonly [number, number, number]): [number, number, number] {
  const n = lut.size;
  const max = n - 1;
  const s = [clamp01(rgb[0]) * max, clamp01(rgb[1]) * max, clamp01(rgb[2]) * max];
  const p = s.map((v) => Math.floor(v));
  const q = p.map((v) => Math.min(v + 1, max));
  const dr = s[0] - p[0];
  const dg = s[1] - p[1];
  const db = s[2] - p[2];
  const d = lut.data;
  const at = (r: number, g: number, b: number) => ((b * n + g) * n + r) * 3;
  const c000 = at(p[0], p[1], p[2]);
  const c111 = at(q[0], q[1], q[2]);
  let w: [number, number, number, number];
  let i1: number;
  let i2: number;
  if (dr > dg) {
    if (dg > db) { w = [1 - dr, dr - dg, dg - db, db]; i1 = at(q[0], p[1], p[2]); i2 = at(q[0], q[1], p[2]); }
    else if (dr > db) { w = [1 - dr, dr - db, db - dg, dg]; i1 = at(q[0], p[1], p[2]); i2 = at(q[0], p[1], q[2]); }
    else { w = [1 - db, db - dr, dr - dg, dg]; i1 = at(p[0], p[1], q[2]); i2 = at(q[0], p[1], q[2]); }
  } else if (db > dg) { w = [1 - db, db - dg, dg - dr, dr]; i1 = at(p[0], p[1], q[2]); i2 = at(p[0], q[1], q[2]); }
  else if (db > dr) { w = [1 - dg, dg - db, db - dr, dr]; i1 = at(p[0], q[1], p[2]); i2 = at(p[0], q[1], q[2]); }
  else { w = [1 - dg, dg - dr, dr - db, db]; i1 = at(p[0], q[1], p[2]); i2 = at(q[0], q[1], p[2]); }
  const out: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < 3; k++) out[k] = w[0] * d[c000 + k] + w[1] * d[i1 + k] + w[2] * d[i2 + k] + w[3] * d[c111 + k];
  return out;
}

/** The look on one colour (0..1), mixed with the colour by `amount`. */
export function applyLook(lut: Lut, amount: number, rgb: readonly [number, number, number]): [number, number, number] {
  const a = clamp01(amount);
  const v = lutAt(lut, rgb);
  return [0, 1, 2].map((k) => clamp01(rgb[k] + (v[k] - rgb[k]) * a)) as [number, number, number];
}

/** A LUT built from a function, `size` points a side, values held to 0..1. */
export function lutFrom(size: number, f: (rgb: [number, number, number]) => readonly [number, number, number]): Lut {
  const data = new Float32Array(size * size * size * 3);
  let o = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    const v = f([r / (size - 1), g / (size - 1), b / (size - 1)]);
    data[o++] = clamp01(v[0]); data[o++] = clamp01(v[1]); data[o++] = clamp01(v[2]);
  }
  return { size, data };
}

/** The LUT mixed with an identity LUT by `amount` (what the export writes; equal to mixing per pixel). */
export function mixLut(lut: Lut, amount: number): Lut {
  const a = clamp01(amount);
  const n = lut.size;
  const out = new Float32Array(lut.data.length);
  let o = 0;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    const id = [r / (n - 1), g / (n - 1), b / (n - 1)];
    for (let k = 0; k < 3; k++, o++) out[o] = id[k] + (lut.data[o] - id[k]) * a;
  }
  return { size: n, data: out };
}

/** Stored form of an imported LUT: each value as a 16-bit level, little-endian (both sides read it with `lutFromLevels`). */
export function lutToLevels(lut: Lut): Uint8Array {
  const out = new Uint8Array(lut.data.length * 2);
  for (let i = 0; i < lut.data.length; i++) { const v = Math.round(clamp01(lut.data[i]) * 65535); out[i * 2] = v & 255; out[i * 2 + 1] = v >> 8; }
  return out;
}
export function lutFromLevels(size: number, bytes: Uint8Array): Lut | null {
  const count = size * size * size * 3;
  if (size < MIN_LUT_SIZE || size > MAX_LUT_SIZE || bytes.length !== count * 2) return null;
  const data = new Float32Array(count);
  for (let i = 0; i < count; i++) data[i] = (bytes[i * 2] | (bytes[i * 2 + 1] << 8)) / 65535;
  return { size, data };
}

/* ---------------------------------------------------------------- built-ins */

const LUMA = [0.2126, 0.7152, 0.0722];
const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
const srgb = (x: number) => { const v = clamp01(x); return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; };
const lumaOf = (c: readonly number[]) => LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2];
/** An S-curve about the middle (power `p` > 1 adds contrast, < 1 takes it away); never clips. */
const sCurve = (x: number, p: number) => (x < 0.5 ? 0.5 * Math.pow(2 * clamp01(x), p) : 1 - 0.5 * Math.pow(2 - 2 * clamp01(x), p));

/**
 * How much a colour reads as skin, 0..1: hue near orange (about 25 degrees, where skin of every tone sits) and
 * a moderate saturation. Looks that push saturation or hue hold back there, the complaint with filters that
 * turn faces orange or grey (CapCut and Instagram filter reviews).
 */
export function skinWeight(c: readonly number[]): number {
  const mx = Math.max(c[0], c[1], c[2]);
  const mn = Math.min(c[0], c[1], c[2]);
  const chroma = mx - mn;
  if (mx <= 0.05 || chroma <= 0.02) return 0;
  let h: number;
  if (mx === c[0]) h = 60 * (((c[1] - c[2]) / chroma) % 6);
  else if (mx === c[1]) h = 60 * ((c[2] - c[0]) / chroma + 2);
  else h = 60 * ((c[0] - c[1]) / chroma + 4);
  if (h < 0) h += 360;
  const dh = Math.min(Math.abs(h - 25), 360 - Math.abs(h - 25));
  const sat = chroma / mx;
  return Math.exp(-((dh / 22) ** 2)) * Math.min(1, sat / 0.15) * Math.min(1, Math.max(0, (0.85 - sat) / 0.25));
}

/** Saturation about the colour's own luma, `s` 1 = unchanged. */
function saturate(c: readonly number[], s: number): number[] {
  const y = lumaOf(c);
  return [y + (c[0] - y) * s, y + (c[1] - y) * s, y + (c[2] - y) * s];
}

/** White balance-like gains in linear light that keep a grey's brightness. */
function tintLinear(c: readonly number[], gains: readonly number[]): number[] {
  const k = lumaOf(gains);
  return [0, 1, 2].map((i) => srgb(lin(c[i]) * (gains[i] / k)));
}

const LOOKS: Record<BuiltinLookId, (c: [number, number, number]) => number[]> = {
  // Golden hour: warmer in linear light, a touch more saturation away from skin.
  warm: (c) => {
    const w = tintLinear(c, [1.1, 1.0, 0.86]);
    return saturate(w, 1 + 0.08 * (1 - skinWeight(c)));
  },
  // Daylight blue: cooler, slightly calmer, skin kept from going grey.
  cool: (c) => {
    const w = tintLinear(c, [0.9, 1.0, 1.12]);
    return saturate(w, 0.94 + 0.06 * skinWeight(c));
  },
  // Print film: lifted blacks, gentle S-curve, teal shadows and warm highlights, a little less saturation.
  film: (c) => {
    const y = lumaOf(c);
    const sh = (1 - y) * (1 - y);
    const hi = y * y;
    const toned = [0, 1, 2].map((i) => 0.035 + 0.93 * sCurve(c[i], 1.18) + sh * [-0.018, 0.006, 0.022][i] + hi * [0.02, 0.004, -0.022][i]);
    return saturate(toned, 0.86 + 0.08 * skinWeight(c));
  },
  // Black and white from the picture's brightness in light, with a little contrast.
  mono: (c) => {
    const y = srgb(lumaOf([lin(c[0]), lin(c[1]), lin(c[2])]));
    const v = sCurve(y, 1.12);
    return [v, v, v];
  },
  // More contrast and vibrance: muted colours gain the most, skin the least.
  punchy: (c) => {
    const s = [0, 1, 2].map((i) => sCurve(c[i], 1.22));
    const mx = Math.max(...c);
    const sat = mx > 0 ? (mx - Math.min(...c)) / mx : 0;
    return saturate(s, 1 + 0.32 * (1 - sat) * (1 - 0.7 * skinWeight(c)));
  },
  // Soft and airy: less contrast, lifted blacks, highlights rolled off, a little less saturation.
  soft: (c) => {
    const s = [0, 1, 2].map((i) => 0.03 + 0.94 * sCurve(c[i], 0.84));
    return saturate(s, 0.92);
  },
};

const builtins = new Map<BuiltinLookId, Lut>();
/** A built-in look's LUT (made once, LOOK_SIZE points a side). */
export function builtinLut(id: BuiltinLookId): Lut {
  let lut = builtins.get(id);
  if (!lut) { lut = lutFrom(LOOK_SIZE, (c) => LOOKS[id](c) as [number, number, number]); builtins.set(id, lut); }
  return lut;
}

/* ------------------------------------------------------------------- .cube */

export interface ParsedCube { lut: Lut; title: string; kind: '1d' | '3d' }
export type CubeResult = ({ ok: true } & ParsedCube) | { ok: false; message: string };

const NUM = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
const refuse = (message: string): CubeResult => ({ ok: false, message });

interface CubeHead { title: string; size3: number; size1: number; min: number[]; max: number[]; rows: number[][] }

function readCube(text: string): CubeHead | string {
  const head: CubeHead = { title: '', size3: 0, size1: 0, min: [0, 0, 0], max: [1, 1, 1], rows: [] };
  const lines = text.split(/\r\n|\n|\r/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/#.*/, '').trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const key = parts[0].toUpperCase();
    if (NUM.test(parts[0])) {
      if (parts.length !== 3 || !parts.every((p) => NUM.test(p))) return `Line ${i + 1} is not three numbers.`;
      const row = parts.map(Number);
      if (!row.every(Number.isFinite)) return `Line ${i + 1} has a number out of range.`;
      head.rows.push(row);
    } else if (head.rows.length) return `Line ${i + 1}: settings must come before the colour lines.`;
    else if (key === 'TITLE') head.title = line.slice(5).trim().replace(/^"|"$/g, '').slice(0, 120);
    else if (key === 'LUT_3D_SIZE' || key === 'LUT_1D_SIZE') {
      const n = Number(parts[1]);
      if (!Number.isInteger(n)) return `${key} must be a whole number.`;
      if (key === 'LUT_3D_SIZE') head.size3 = n; else head.size1 = n;
    } else if (key === 'DOMAIN_MIN' || key === 'DOMAIN_MAX') {
      const v = parts.slice(1).map(Number);
      if (v.length !== 3 || !v.every(Number.isFinite)) return `${key} must be three numbers.`;
      if (key === 'DOMAIN_MIN') head.min = v; else head.max = v;
    } else if (key === 'LUT_3D_INPUT_RANGE' || key === 'LUT_1D_INPUT_RANGE') {
      // Resolve's spelling of the domain: one low and one high for all three channels.
      const v = parts.slice(1).map(Number);
      if (v.length !== 2 || !v.every(Number.isFinite)) return `${key} must be two numbers.`;
      head.min = [v[0], v[0], v[0]];
      head.max = [v[1], v[1], v[1]];
    } else return `Line ${i + 1}: "${parts[0].slice(0, 30)}" is not a .cube setting.`;
  }
  return head;
}

/** Samples a channel's 1D table (linear between entries) at an input value, inside the table's domain. */
function table1d(rows: number[][], ch: number, x: number, lo: number, hi: number): number {
  const n = rows.length;
  const u = clamp01((x - lo) / (hi - lo)) * (n - 1);
  const i = Math.min(n - 2, Math.floor(u));
  const f = u - i;
  return rows[i][ch] + (rows[i + 1][ch] - rows[i][ch]) * f;
}

/**
 * Reads a .cube file (Adobe Cube LUT Specification 1.0, with Resolve's INPUT_RANGE spelling): a 3D cube of 2..65
 * points a side or a 1D table of 2..65536 entries, `#` comments, TITLE, DOMAIN_MIN/MAX. Values are held to 0..1.
 * A domain other than 0..1 is resampled onto 0..1 (the picture's values); a 1D table becomes a 33-point cube.
 * A file with both a 1D shaper and a 3D cube is refused (rare outside Resolve's own exports).
 */
export function parseCube(text: string): CubeResult {
  if (text.length > MAX_CUBE_BYTES) return refuse('LUT files can be up to 16 MB.');
  if (/[\0-\x08\x0e-\x1f]/.test(text.slice(0, 4096))) return refuse('That is not a .cube text file.');
  const head = readCube(text);
  if (typeof head === 'string') return refuse(head);
  const { size3, size1, min, max, rows } = head;
  if (size3 && size1) return refuse('LUTs with a 1D shaper and a 3D cube together are not supported. Export it as a plain 3D cube.');
  if (!size3 && !size1) return refuse('No LUT_3D_SIZE or LUT_1D_SIZE: this is not a .cube LUT.');
  if (!min.every((lo, i) => max[i] > lo)) return refuse('DOMAIN_MAX must be above DOMAIN_MIN.');
  const unit = min.every((v) => v === 0) && max.every((v) => v === 1);
  if (size1) {
    if (size1 < MIN_LUT_SIZE || size1 > MAX_LUT_1D) return refuse(`LUT_1D_SIZE must be 2 to ${MAX_LUT_1D}.`);
    if (rows.length !== size1) return refuse(`The file has ${rows.length} colour lines; LUT_1D_SIZE ${size1} needs ${size1}.`);
    const lut = lutFrom(LOOK_SIZE, (c) => [0, 1, 2].map((k) => table1d(rows, k, c[k], min[k], max[k])) as [number, number, number]);
    return { ok: true, lut, title: head.title, kind: '1d' };
  }
  if (size3 < MIN_LUT_SIZE || size3 > MAX_LUT_SIZE) return refuse(`LUT_3D_SIZE must be 2 to ${MAX_LUT_SIZE}.`);
  if (rows.length !== size3 ** 3) return refuse(`The file has ${rows.length} colour lines; LUT_3D_SIZE ${size3} needs ${size3 ** 3}.`);
  const data = new Float32Array(rows.length * 3);
  rows.forEach((r, i) => { data[i * 3] = clamp01(r[0]); data[i * 3 + 1] = clamp01(r[1]); data[i * 3 + 2] = clamp01(r[2]); });
  const raw: Lut = { size: size3, data };
  if (unit) return { ok: true, lut: raw, title: head.title, kind: '3d' };
  // The picture's 0..1 placed inside the file's domain, read through the file's own cube.
  const lut = lutFrom(size3, (c) => lutAt(raw, [0, 1, 2].map((k) => (c[k] - min[k]) / (max[k] - min[k])) as [number, number, number]));
  return { ok: true, lut, title: head.title, kind: '3d' };
}

/**
 * True when a LUT looks made for log footage (a camera's flat profile) rather than a normal picture: its name
 * says so, or it pulls a normal picture's shadows to black while steepening the middle a lot. Such a LUT on a
 * webcam or phone picture looks crushed and over-saturated (the usual complaint), so the editor says so and
 * suggests a lower Intensity.
 */
export function looksLogInput(lut: Lut, label: string): boolean {
  if (/(^|[^a-z])([svcfnd]-?log[23]?|log-?c|log3g10|logc[34]?|cineon|log ?to ?rec|log2|log3)([^a-z]|$)/i.test(label)) return true;
  const grey = (v: number) => lumaOf(lutAt(lut, [v, v, v]));
  const slope = (grey(0.6) - grey(0.4)) / 0.2;
  return slope > 1.9 && grey(0.15) < 0.03;
}
