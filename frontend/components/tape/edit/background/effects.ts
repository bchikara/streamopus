import { gaussianKernel, type EffectPlan } from '@/lib/edit/grade';

/**
 * The preview's picture effects (lib/edit/grade.ts): one WebGL2 context drawing a finished tile (the compositor's
 * output, before the browser's video turn, lib/edit/videoTurn.ts) through blur, sharpen, glow and vignette, in that order, then the turn. Each
 * step is grade.ts applyEffects, the maths the export's filters are measured against (backend
 * services/export/__checks__/export-grade.check.ts):
 *   blur      a separable Gaussian with the reference's own taps (gaussianKernel), edges held
 *   sharpen   the tile plus `amount` times what a small Gaussian takes away, clipped
 *   glow      a blurred copy laid over in screen mode at `opacity`
 *   vignette  ffmpeg vignette's natural factor, cos(angle d)^4
 * Intermediate steps are 8-bit textures, as the export's 8-bit filters are.
 */

const MAX_RADIUS = 60;

const VERT = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const BLUR = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uStep;
uniform int uRadius;
uniform float uW[${MAX_RADIUS + 1}];
out vec4 outColor;
void main() {
  ivec2 size = textureSize(uSrc, 0);
  vec2 px = gl_FragCoord.xy;
  vec4 sum = texture(uSrc, px / vec2(size)) * uW[0];
  for (int i = 1; i <= ${MAX_RADIUS}; i++) {
    if (i > uRadius) break;
    vec2 o = uStep * float(i);
    sum += (texture(uSrc, clamp(px + o, vec2(0.5), vec2(size) - 0.5) / vec2(size)) + texture(uSrc, clamp(px - o, vec2(0.5), vec2(size) - 0.5) / vec2(size))) * uW[i];
  }
  outColor = sum;
}`;

const COMBINE = `#version 300 es
precision highp float;
uniform sampler2D uA, uB, uTurn;
uniform int uMode, uTurnOn;
uniform float uAmount, uAngle;
out vec4 outColor;
void main() {
  ivec2 size = textureSize(uA, 0);
  vec2 uv = gl_FragCoord.xy / vec2(size);
  vec4 a = texture(uA, uv);
  vec3 c = a.rgb;
  if (uMode == 1) c = clamp(c + uAmount * (c - texture(uB, uv).rgb), 0.0, 1.0);
  else if (uMode == 2) { vec3 b = texture(uB, uv).rgb; c = c + (1.0 - (1.0 - c) * (1.0 - b) - c) * uAmount; }
  if (uAngle > 0.0) {
    vec2 d = trunc(floor(gl_FragCoord.xy) - vec2(size) / 2.0);
    float k = length(d) / length(vec2(size) / 2.0);
    float f = k > 1.0 ? 0.0 : pow(cos(uAngle * k), 4.0);
    c *= f;
  }
  if (uTurnOn == 1) {
    vec3 t = (clamp(c, 0.0, 1.0) * 255.0 + 0.5) / 256.0;
    c = vec3(texture(uTurn, vec2(t.r, 0.5)).r, texture(uTurn, vec2(t.g, 0.5)).r, texture(uTurn, vec2(t.b, 0.5)).r);
  }
  outColor = vec4(c, a.a);
}`;

interface Target { tex: WebGLTexture; fb: WebGLFramebuffer }
interface Fx { gl: WebGL2RenderingContext; canvas: HTMLCanvasElement; blur: WebGLProgram; combine: WebGLProgram; src: WebGLTexture; turn: WebGLTexture; pool: Target[]; size: { w: number; h: number } }
let fx: Fx | null | undefined;

function program(gl: WebGL2RenderingContext, frag: string): WebGLProgram | null {
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]] as const) {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return null;
    gl.attachShader(prog, s);
  }
  gl.bindAttribLocation(prog, 0, 'p');
  gl.linkProgram(prog);
  return gl.getProgramParameter(prog, gl.LINK_STATUS) ? prog : null;
}

function texture(gl: WebGL2RenderingContext): WebGLTexture {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
  return t;
}

function setup(): Fx | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false });
  if (!gl) return null;
  const blur = program(gl, BLUR);
  const combine = program(gl, COMBINE);
  if (!blur || !combine) return null;
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  return { gl, canvas, blur, combine, src: texture(gl), turn: texture(gl), pool: [], size: { w: 0, h: 0 } };
}

/** Three render targets the tile's size (made again when the size changes). */
function targets(f: Fx, w: number, h: number): Target[] {
  const { gl } = f;
  if (f.size.w !== w || f.size.h !== h) {
    for (const t of f.pool) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    f.pool = [0, 1, 2].map(() => {
      const tex = texture(gl);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fb };
    });
    f.size = { w, h };
  }
  return f.pool;
}

/** Blurs `src` into `out` through `tmp` (horizontal, then vertical). */
function blurInto(f: Fx, src: WebGLTexture, tmp: Target, out: Target, sigma: number): void {
  const { gl } = f;
  const k = gaussianKernel(sigma);
  const r = (k.length - 1) / 2;
  // Beyond MAX_RADIUS taps the kernel is sampled in wider steps (the weights renormalised); only very wide blurs.
  const stride = Math.max(1, Math.ceil(r / MAX_RADIUS));
  const n = Math.floor(r / stride);
  const w = Array.from({ length: MAX_RADIUS + 1 }, (_, i) => (i <= n ? k[r + i * stride] : 0));
  const sum = w[0] + 2 * w.slice(1).reduce((a, b) => a + b, 0);
  gl.useProgram(f.blur);
  gl.uniform1fv(gl.getUniformLocation(f.blur, 'uW'), w.map((v) => v / sum));
  gl.uniform1i(gl.getUniformLocation(f.blur, 'uRadius'), n);
  gl.uniform1i(gl.getUniformLocation(f.blur, 'uSrc'), 0);
  gl.activeTexture(gl.TEXTURE0);
  for (const [from, to, step] of [[src, tmp, [stride, 0]], [tmp.tex, out, [0, stride]]] as const) {
    gl.bindTexture(gl.TEXTURE_2D, from);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb);
    gl.uniform2f(gl.getUniformLocation(f.blur, 'uStep'), step[0], step[1]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

function combineInto(f: Fx, a: WebGLTexture, b: WebGLTexture | null, out: Target | null, mode: number, amount: number, angle: number, turn: boolean): void {
  const { gl } = f;
  gl.useProgram(f.combine);
  const loc = (n: string) => gl.getUniformLocation(f.combine, n);
  for (const [unit, tex, name] of [[0, a, 'uA'], [1, b ?? a, 'uB'], [2, f.turn, 'uTurn']] as const) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(loc(name), unit); }
  gl.uniform1i(loc('uMode'), mode);
  gl.uniform1i(loc('uTurnOn'), turn ? 1 : 0);
  gl.uniform1f(loc('uAmount'), amount);
  gl.uniform1f(loc('uAngle'), angle);
  gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fb : null);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

/**
 * The effects on a drawn tile (`input`, `w` x `h`, the file's own values) with the video turn (`turn`, 256 values) at
 * the end. Returns this module's canvas holding the result (copy it at once), or null without WebGL2.
 */
export function drawEffects(input: TexImageSource, w: number, h: number, plan: EffectPlan, turn: number[]): HTMLCanvasElement | null {
  if (fx === undefined) fx = setup();
  if (!fx) return null;
  const f = fx;
  const { gl } = f;
  if (f.canvas.width !== w || f.canvas.height !== h) { f.canvas.width = w; f.canvas.height = h; }
  gl.viewport(0, 0, w, h);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, f.src);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, input);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.bindTexture(gl.TEXTURE_2D, f.turn);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 1, 0, gl.RED, gl.UNSIGNED_BYTE, Uint8Array.from(turn, (v) => Math.round(Math.min(1, Math.max(0, v)) * 255)));
  const pool = targets(f, w, h);
  let cur: WebGLTexture = f.src;
  // A target holding neither of the given textures (three are enough: the picture, a blur's first pass, its result).
  const free = (...not: WebGLTexture[]): Target => pool.find((t) => !not.includes(t.tex)) as Target;
  if (plan.blur) { const tmp = free(cur); const out = free(cur, tmp.tex); blurInto(f, cur, tmp, out, plan.blur.sigma); cur = out.tex; }
  for (const [step, mode, amount] of [[plan.sharpen, 1, plan.sharpen?.amount ?? 0], [plan.glow, 2, plan.glow?.opacity ?? 0]] as const) {
    if (!step) continue;
    const tmp = free(cur);
    const blurred = free(cur, tmp.tex);
    blurInto(f, cur, tmp, blurred, step.sigma);
    combineInto(f, cur, blurred.tex, tmp, mode, amount, 0, false);
    cur = tmp.tex;
  }
  combineInto(f, cur, null, null, 0, 0, plan.vignette?.angle ?? 0, true);
  return f.canvas;
}
