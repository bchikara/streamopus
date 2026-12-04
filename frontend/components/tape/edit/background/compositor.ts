import { EDGE } from '@/lib/edit/background';
import type { Lut } from '@/lib/edit/looks';

/**
 * The preview's background compositor: one WebGL2 context for the whole editor, drawing one tile at a time into
 * its own canvas, which the caller copies where it wants it (the tile's canvas, a transition side). Per pixel it
 * does what the export's filter graph does (backend services/export/backgroundFilter.ts), in the same order:
 *
 *   tile pixel -> the file's picture (framing as one affine map) -> mask: green-screen key (ffmpeg chromakey's
 *   3x3 chroma distance) or the segmenter's levels (bilinear, then edgeAlpha) -> picture: despill, colour (the
 *   picture's curves and saturation, lib/edit/pictureDisplay.ts raw tables; then a camera's look, a 3D LUT read
 *   tetrahedrally as lib/edit/looks.ts lutAt and ffmpeg's lut3d, mixed by its intensity; then the grade, lib/edit/grade.ts:
 *   curves and wheels as 8-bit tables, the HSL secondary's LUT read the same way) -> over the background (blur of the
 *   picture, a colour, an image) or see-through (canvas) -> the browser's video turn (lib/edit/videoTurn.ts, measured; none
 *   on Linux Chrome), so it looks as the exported file
 *   will when played (the tile's video element gets that turn from the browser itself).
 *
 * The shader's key, despill and edge lines are lib/edit/background.ts keyDistance/keyAlpha, despill and edgeAlpha.
 */

export interface DrawSpec {
  video: TexImageSource; vw: number; vh: number;
  w: number; h: number;
  affine: [number, number, number, number, number, number];
  mode: 0 | 1 | 2 | 3; // blur, colour, image, canvas
  mask: Uint8Array | null; maskSize: number;
  key: { uv: [number, number]; similarity: number; smoothness: number; spill: number; blue: boolean } | null;
  /** Colour tables (3 x 256, raw) and the saturation matrix; null when the colour is untouched. */
  color: { tables: [number[], number[], number[]]; matrix: number[] } | null;
  /** A look (lib/edit/looks.ts): its LUT, a key naming it (the GPU copy is kept per key) and its intensity 0..1. */
  look: { key: string; lut: Lut; amount: number } | null;
  /** The grade after the look (lib/edit/grade.ts): curves and wheels as three 8-bit tables (0..1), the HSL secondary's LUT. */
  grade: { tables: [number[], number[], number[]] | null; hsl: { key: string; lut: Lut } | null } | null;
  /** A shared screen shown whole: tile pixels outside the picture are the background colour. */
  outside: boolean;
  turn: number[];
  /** The colour background, raw 0..1 (the file's own values, as the export encodes it). */ bg: [number, number, number];
  image: TexImageSource | null; imageCover: { scale: [number, number]; offset: [number, number] } | null;
  /** Blur sigma in the file's pixels. */ sigma: number;
}

const VERT = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uVideo, uMask, uLut, uTurn, uImage, uGrade;
uniform highp sampler3D uLook, uHsl;
uniform int uLookSize, uHslSize, uGradeOn, uHslOn, uOutside;
uniform float uLookAmount;
uniform vec2 uTile, uTexel, uKeyUV, uImgScale, uImgOff;
uniform mat3 uMat;
uniform vec3 uBg;
uniform float uA, uB, uC, uD, uE, uF, uSim, uSmooth, uSpill, uLod, uSigma;
uniform int uMode, uKeyed, uBlue, uColor, uHasMask, uLookOn;
out vec4 outColor;
vec2 toUv(vec2 px) { return vec2(uA * px.x + uB * px.y + uC, uD * px.x + uE * px.y + uF); }
vec2 chroma(vec3 c) {
  vec3 s = c * 255.0; float y = dot(s, vec3(0.2126, 0.7152, 0.0722));
  return vec2(128.0 + (s.b - y) / 1.8556 * (224.0 / 255.0), 128.0 + (s.r - y) / 1.5748 * (224.0 / 255.0));
}
float keyAlpha(vec2 uv) {
  float diff = 0.0;
  for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
    vec2 d = chroma(texture(uVideo, uv + vec2(float(dx), float(dy)) * uTexel).rgb) - uKeyUV;
    diff += sqrt(dot(d, d) / (255.0 * 255.0 * 2.0));
  }
  diff /= 9.0;
  return uSmooth > 0.0001 ? clamp((diff - uSim) / uSmooth, 0.0, 1.0) : step(uSim, diff);
}
vec3 despill(vec3 c) {
  if (uBlue == 1) { float m = max(c.b - (c.r * 0.5 + c.g * 0.5), 0.0); c.b = max(c.b - m * uSpill, 0.0); }
  else { float m = max(c.g - (c.r * 0.5 + c.b * 0.5), 0.0); c.g = max(c.g - m * uSpill, 0.0); }
  return c;
}
vec3 node(highp sampler3D t, ivec3 i) { return texelFetch(t, i, 0).rgb; }
// lib/edit/looks.ts lutAt: the same six tetrahedra and the same choice on ties.
vec3 lookAt(highp sampler3D t, int size, vec3 c) {
  float mx = float(size - 1);
  vec3 s = clamp(c, 0.0, 1.0) * mx;
  ivec3 p = ivec3(floor(s));
  ivec3 q = min(p + 1, ivec3(size - 1));
  vec3 d = s - vec3(p);
  vec3 c000 = node(t, p); vec3 c111 = node(t, q);
  if (d.r > d.g) {
    if (d.g > d.b) return (1.0 - d.r) * c000 + (d.r - d.g) * node(t, ivec3(q.r, p.g, p.b)) + (d.g - d.b) * node(t, ivec3(q.r, q.g, p.b)) + d.b * c111;
    if (d.r > d.b) return (1.0 - d.r) * c000 + (d.r - d.b) * node(t, ivec3(q.r, p.g, p.b)) + (d.b - d.g) * node(t, ivec3(q.r, p.g, q.b)) + d.g * c111;
    return (1.0 - d.b) * c000 + (d.b - d.r) * node(t, ivec3(p.r, p.g, q.b)) + (d.r - d.g) * node(t, ivec3(q.r, p.g, q.b)) + d.g * c111;
  }
  if (d.b > d.g) return (1.0 - d.b) * c000 + (d.b - d.g) * node(t, ivec3(p.r, p.g, q.b)) + (d.g - d.r) * node(t, ivec3(p.r, q.g, q.b)) + d.r * c111;
  if (d.b > d.r) return (1.0 - d.g) * c000 + (d.g - d.b) * node(t, ivec3(p.r, q.g, p.b)) + (d.b - d.r) * node(t, ivec3(p.r, q.g, q.b)) + d.r * c111;
  return (1.0 - d.g) * c000 + (d.g - d.r) * node(t, ivec3(p.r, q.g, p.b)) + (d.r - d.b) * node(t, ivec3(q.r, q.g, p.b)) + d.b * c111;
}
vec3 grade(vec3 c) {
  if (uColor == 1) {
    vec3 t = (clamp(c, 0.0, 1.0) * 255.0 + 0.5) / 256.0;
    vec3 v = vec3(texture(uLut, vec2(t.r, 0.5 / 3.0)).r, texture(uLut, vec2(t.g, 1.5 / 3.0)).r, texture(uLut, vec2(t.b, 2.5 / 3.0)).r);
    c = clamp(uMat * v, 0.0, 1.0);
  }
  if (uLookOn == 1) c = clamp(mix(c, lookAt(uLook, uLookSize, c), uLookAmount), 0.0, 1.0);
  if (uGradeOn == 1) {
    vec3 t = (clamp(c, 0.0, 1.0) * 255.0 + 0.5) / 256.0;
    c = vec3(texture(uGrade, vec2(t.r, 0.5 / 3.0)).r, texture(uGrade, vec2(t.g, 1.5 / 3.0)).r, texture(uGrade, vec2(t.b, 2.5 / 3.0)).r);
  }
  if (uHslOn == 1) c = clamp(lookAt(uHsl, uHslSize, c), 0.0, 1.0);
  return c;
}
vec3 turn(vec3 c) {
  vec3 t = (clamp(c, 0.0, 1.0) * 255.0 + 0.5) / 256.0;
  return vec3(texture(uTurn, vec2(t.r, 0.5)).r, texture(uTurn, vec2(t.g, 0.5)).r, texture(uTurn, vec2(t.b, 0.5)).r);
}
vec3 blurred(vec2 uv) {
  vec3 sum = vec3(0.0); float wsum = 0.0;
  for (int i = -3; i <= 3; i++) for (int j = -3; j <= 3; j++) {
    vec2 o = vec2(float(i), float(j)) * 0.7;
    float w = exp(-0.5 * dot(o, o));
    sum += textureLod(uVideo, uv + o * uSigma * uTexel, uLod).rgb * w; wsum += w;
  }
  return sum / wsum;
}
void main() {
  vec2 px = vec2(gl_FragCoord.x, uTile.y - gl_FragCoord.y);
  vec2 raw = toUv(px);
  if (uOutside == 1 && (raw.x < -0.0005 || raw.y < -0.0005 || raw.x > 1.0005 || raw.y > 1.0005)) { outColor = vec4(turn(uBg), 1.0); return; }
  vec2 uv = clamp(raw, vec2(0.0), vec2(1.0));
  vec3 fg = texture(uVideo, uv).rgb;
  float a;
  if (uKeyed == 1) { a = keyAlpha(uv); fg = despill(fg); }
  else if (uHasMask == 1) { float c = texture(uMask, uv).r; float u = clamp((c - ${EDGE.lo.toFixed(4)}) / ${(EDGE.hi - EDGE.lo).toFixed(4)}, 0.0, 1.0); a = u * u * (3.0 - 2.0 * u); }
  else a = 1.0;
  fg = grade(fg);
  if (uMode == 3) { vec3 t = turn(fg); outColor = vec4(t * a, a); return; }
  vec3 bg;
  if (uMode == 0) bg = grade(blurred(uv));
  else if (uMode == 2) bg = texture(uImage, uImgOff + px / uTile * uImgScale).rgb;
  else bg = uBg;
  outColor = vec4(turn(mix(bg, fg, a)), 1.0);
}`;

interface Gl { gl: WebGL2RenderingContext; prog: WebGLProgram; tex: Record<'video' | 'mask' | 'lut' | 'turn' | 'image' | 'grade', WebGLTexture>; loc: (n: string) => WebGLUniformLocation | null; looks: Map<string, WebGLTexture> }
let ctx: Gl | null | undefined;
const LOOK_UNIT = 5;
const HSL_UNIT = 6;
/** GPU copies of looks kept at once (a few people with different looks; dropped oldest first). */
const MAX_LOOK_TEXTURES = 8;
let canvas: HTMLCanvasElement | null = null;

function compile(gl: WebGL2RenderingContext): WebGLProgram | null {
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return null;
    gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  return gl.getProgramParameter(prog, gl.LINK_STATUS) ? prog : null;
}

function setup(): Gl | null {
  canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false });
  if (!gl) return null;
  const prog = compile(gl);
  if (!prog) return null;
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const p = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(p);
  gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
  const make = (unit: number, name: string) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.uniform1i(gl.getUniformLocation(prog, name), unit);
    return t;
  };
  const tex = { video: make(0, 'uVideo'), mask: make(1, 'uMask'), lut: make(2, 'uLut'), turn: make(3, 'uTurn'), image: make(4, 'uImage'), grade: make(7, 'uGrade') };
  gl.uniform1i(gl.getUniformLocation(prog, 'uLook'), LOOK_UNIT);
  gl.uniform1i(gl.getUniformLocation(prog, 'uHsl'), HSL_UNIT);
  return { gl, prog, tex, loc: (n) => gl.getUniformLocation(prog, n), looks: new Map() };
}

/** True when this browser can draw removed backgrounds in the preview. */
export function compositorReady(): boolean {
  if (ctx === undefined) ctx = typeof document === 'undefined' ? null : setup();
  return Boolean(ctx);
}

function table(gl: WebGL2RenderingContext, unit: number, tex: WebGLTexture, rows: number[][]): void {
  const data = new Uint8Array(256 * rows.length);
  rows.forEach((r, y) => { for (let i = 0; i < 256; i++) data[y * 256 + i] = Math.round(Math.min(1, Math.max(0, r[Math.round((i * (r.length - 1)) / 255)])) * 255); });
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, rows.length, 0, gl.RED, gl.UNSIGNED_BYTE, data);
}

/** Binds a LUT (a look, an HSL secondary) as a float 3D texture (read with texelFetch, so no filtering), uploading it once per key. */
function bindLook(g: Gl, look: { key: string; lut: Lut }, unit = LOOK_UNIT): void {
  const { gl, looks } = g;
  gl.activeTexture(gl.TEXTURE0 + unit);
  let t = looks.get(look.key);
  if (t) { looks.delete(look.key); looks.set(look.key, t); gl.bindTexture(gl.TEXTURE_3D, t); return; }
  t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, t);
  for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, p, gl.NEAREST);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const n = look.lut.size;
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB32F, n, n, n, 0, gl.RGB, gl.FLOAT, look.lut.data);
  looks.set(look.key, t);
  while (looks.size > MAX_LOOK_TEXTURES) { const [k, old] = looks.entries().next().value as [string, WebGLTexture]; gl.deleteTexture(old); looks.delete(k); }
}

function upload(g: Gl, s: DrawSpec): void {
  const { gl, tex } = g;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex.video);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, s.video);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, s.mode === 0 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  if (s.mode === 0) gl.generateMipmap(gl.TEXTURE_2D);
  if (s.mask) {
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, tex.mask);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, s.maskSize, s.maskSize, 0, gl.RED, gl.UNSIGNED_BYTE, s.mask);
  }
  if (s.color) table(gl, 2, tex.lut, s.color.tables);
  if (s.look) bindLook(g, s.look);
  if (s.grade?.tables) table(gl, 7, tex.grade, s.grade.tables);
  if (s.grade?.hsl) bindLook(g, s.grade.hsl, HSL_UNIT);
  table(gl, 3, tex.turn, [s.turn]);
  if (s.mode === 2 && s.image) {
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, tex.image);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, s.image);
  }
}

/** Draws one tile; returns the compositor's canvas holding it (copy it at once), or null when WebGL2 is missing. */
export function drawBackground(s: DrawSpec): HTMLCanvasElement | null {
  if (!compositorReady() || !ctx || !canvas) return null;
  const g = ctx;
  const { gl, loc } = g;
  if (canvas.width !== s.w || canvas.height !== s.h) { canvas.width = s.w; canvas.height = s.h; }
  gl.viewport(0, 0, s.w, s.h);
  upload(g, s);
  const [a, b, c, d, e, f] = s.affine;
  for (const [n, v] of [['uA', a], ['uB', b], ['uC', c], ['uD', d], ['uE', e], ['uF', f], ['uSim', s.key?.similarity ?? 0], ['uSmooth', s.key?.smoothness ?? 0], ['uSpill', s.key?.spill ?? 0], ['uSigma', Math.max(1, s.sigma / 2.1)], ['uLod', Math.max(0, Math.log2(Math.max(1, s.sigma / 2.1)))]] as const) gl.uniform1f(loc(n), v);
  for (const [n, v] of [['uMode', s.mode], ['uKeyed', s.key ? 1 : 0], ['uBlue', s.key?.blue ? 1 : 0], ['uColor', s.color ? 1 : 0], ['uHasMask', s.mask ? 1 : 0], ['uLookOn', s.look ? 1 : 0], ['uLookSize', s.look?.lut.size ?? 2],
    ['uGradeOn', s.grade?.tables ? 1 : 0], ['uHslOn', s.grade?.hsl ? 1 : 0], ['uHslSize', s.grade?.hsl?.lut.size ?? 2], ['uOutside', s.outside ? 1 : 0]] as const) gl.uniform1i(loc(n), v);
  gl.uniform1f(loc('uLookAmount'), s.look?.amount ?? 0);
  gl.uniform2f(loc('uTile'), s.w, s.h);
  gl.uniform2f(loc('uTexel'), 1 / s.vw, 1 / s.vh);
  gl.uniform2f(loc('uKeyUV'), s.key?.uv[0] ?? 0, s.key?.uv[1] ?? 0);
  gl.uniform2f(loc('uImgScale'), s.imageCover?.scale[0] ?? 1, s.imageCover?.scale[1] ?? 1);
  gl.uniform2f(loc('uImgOff'), s.imageCover?.offset[0] ?? 0, s.imageCover?.offset[1] ?? 0);
  const m = s.color?.matrix ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
  // GLSL matrices are column-major; the saturation matrix is row-major.
  gl.uniformMatrix3fv(loc('uMat'), false, [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]);
  gl.uniform3f(loc('uBg'), s.bg[0], s.bg[1], s.bg[2]);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  return canvas;
}
