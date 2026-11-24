import { EDGE } from '@/lib/edit/background';

/**
 * The preview's background compositor: one WebGL2 context for the whole editor, drawing one tile at a time into
 * its own canvas, which the caller copies where it wants it (the tile's canvas, a transition side). Per pixel it
 * does what the export's filter graph does (backend services/export/backgroundFilter.ts), in the same order:
 *
 *   tile pixel -> the file's picture (framing as one affine map) -> mask: green-screen key (ffmpeg chromakey's
 *   3x3 chroma distance) or the segmenter's levels (bilinear, then edgeAlpha) -> picture: despill, colour (the
 *   picture's curves and saturation, lib/edit/pictureDisplay.ts raw tables) -> over the background (blur of the
 *   picture, a colour, an image) or see-through (canvas) -> Chrome's video turn, so it looks as the exported file
 *   will when played (the tile's video element gets that turn from Chrome itself).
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
  turn: number[];
  /** The colour background, raw 0..1 (the file's own values, as the export encodes it). */ bg: [number, number, number];
  image: TexImageSource | null; imageCover: { scale: [number, number]; offset: [number, number] } | null;
  /** Blur sigma in the file's pixels. */ sigma: number;
}

const VERT = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uVideo, uMask, uLut, uTurn, uImage;
uniform vec2 uTile, uTexel, uKeyUV, uImgScale, uImgOff;
uniform mat3 uMat;
uniform vec3 uBg;
uniform float uA, uB, uC, uD, uE, uF, uSim, uSmooth, uSpill, uLod, uSigma;
uniform int uMode, uKeyed, uBlue, uColor, uHasMask;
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
vec3 grade(vec3 c) {
  if (uColor == 0) return c;
  vec3 t = (clamp(c, 0.0, 1.0) * 255.0 + 0.5) / 256.0;
  vec3 v = vec3(texture(uLut, vec2(t.r, 0.5 / 3.0)).r, texture(uLut, vec2(t.g, 1.5 / 3.0)).r, texture(uLut, vec2(t.b, 2.5 / 3.0)).r);
  return clamp(uMat * v, 0.0, 1.0);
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
  vec2 uv = clamp(toUv(px), vec2(0.0), vec2(1.0));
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

interface Gl { gl: WebGL2RenderingContext; prog: WebGLProgram; tex: Record<'video' | 'mask' | 'lut' | 'turn' | 'image', WebGLTexture>; loc: (n: string) => WebGLUniformLocation | null }
let ctx: Gl | null | undefined;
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
  const tex = { video: make(0, 'uVideo'), mask: make(1, 'uMask'), lut: make(2, 'uLut'), turn: make(3, 'uTurn'), image: make(4, 'uImage') };
  return { gl, prog, tex, loc: (n) => gl.getUniformLocation(prog, n) };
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
  for (const [n, v] of [['uMode', s.mode], ['uKeyed', s.key ? 1 : 0], ['uBlue', s.key?.blue ? 1 : 0], ['uColor', s.color ? 1 : 0], ['uHasMask', s.mask ? 1 : 0]] as const) gl.uniform1i(loc(n), v);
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
