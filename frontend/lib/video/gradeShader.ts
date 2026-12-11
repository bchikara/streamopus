import type { Lut } from '../edit/looks';

/**
 * The camera grading pass (WebGL2): light skin smoothing, then the baked look (lib/video/cameraLook.ts
 * bakeLook) as a 3D texture. One draw a frame. Touch up follows the common real-time beauty filter: an
 * edge-preserving blur (each tap weighted by how close its brightness is, so eyes, hair and outlines stay
 * sharp) mixed in only where the colour reads as skin (YCbCr skin range), by the amount chosen. Low power
 * skips the blur entirely; the look still applies.
 */

const VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 1.0 - (a_pos.y * 0.5 + 0.5));
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
precision mediump sampler3D;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_cam;
uniform sampler3D u_lut;
uniform bool u_hasLut;
uniform float u_lutSize;
uniform float u_smooth;
uniform vec2 u_texel;
uniform vec4 u_crop;

float skin(vec3 c) {
  float cb = 0.5 - 0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b;
  float cr = 0.5 + 0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b;
  float inCb = smoothstep(0.28, 0.33, cb) * (1.0 - smoothstep(0.50, 0.55, cb));
  float inCr = smoothstep(0.51, 0.55, cr) * (1.0 - smoothstep(0.68, 0.72, cr));
  return inCb * inCr;
}

vec2 uv0() { return u_crop.xy + v_uv * u_crop.zw; }

vec3 smoothed(vec3 c) {
  float y0 = dot(c, vec3(0.299, 0.587, 0.114));
  vec3 sum = c;
  float wsum = 1.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 0.5235988;
    for (int r = 1; r <= 2; r++) {
      vec2 off = vec2(cos(a), sin(a)) * u_texel * float(r) * 2.5;
      vec3 s = texture(u_cam, uv0() + off).rgb;
      float d = dot(s, vec3(0.299, 0.587, 0.114)) - y0;
      float w = exp(-d * d * 180.0);
      sum += s * w;
      wsum += w;
    }
  }
  return sum / wsum;
}

void main() {
  vec3 c = texture(u_cam, uv0()).rgb;
  if (u_smooth > 0.0) c = mix(c, smoothed(c), u_smooth * skin(c));
  if (u_hasLut) {
    vec3 p = (c * (u_lutSize - 1.0) + 0.5) / u_lutSize;
    c = texture(u_lut, p).rgb;
  }
  outColor = vec4(c, 1.0);
}`;

interface Uniforms { cam: WebGLUniformLocation | null; lut: WebGLUniformLocation | null; hasLut: WebGLUniformLocation | null; lutSize: WebGLUniformLocation | null; smooth: WebGLUniformLocation | null; texel: WebGLUniformLocation | null; crop: WebGLUniformLocation | null }

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('grade shader: no shader');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`grade shader: ${gl.getShaderInfoLog(sh) ?? 'compile failed'}`);
  return sh;
}

function texture(gl: WebGL2RenderingContext, target: number): WebGLTexture {
  const t = gl.createTexture();
  if (!t) throw new Error('grade shader: no texture');
  gl.bindTexture(target, t);
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (target === gl.TEXTURE_3D) gl.texParameteri(target, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return t;
}

/** One WebGL2 context drawing a video element through the grade onto its canvas. */
export class GradeRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly u: Uniforms;
  private readonly camTex: WebGLTexture;
  private readonly lutTex: WebGLTexture;
  private hasLut = false;
  private lutSize = 2;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL2 unavailable for camera grading');
    this.gl = gl;
    const prog = gl.createProgram();
    if (!prog) throw new Error('grade shader: no program');
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('grade shader: link failed');
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const at = (n: string) => gl.getUniformLocation(prog, n);
    this.u = { cam: at('u_cam'), lut: at('u_lut'), hasLut: at('u_hasLut'), lutSize: at('u_lutSize'), smooth: at('u_smooth'), texel: at('u_texel'), crop: at('u_crop') };
    gl.uniform1i(this.u.cam, 0);
    gl.uniform1i(this.u.lut, 1);
    gl.activeTexture(gl.TEXTURE0);
    this.camTex = texture(gl, gl.TEXTURE_2D);
    gl.activeTexture(gl.TEXTURE1);
    this.lutTex = texture(gl, gl.TEXTURE_3D);
  }

  /** The baked table, or null for colour unchanged. RGB16F filters linearly in every WebGL2. */
  setLut(lut: Lut | null): void {
    const gl = this.gl;
    this.hasLut = !!lut;
    if (!lut) return;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, lut.size, lut.size, lut.size, 0, gl.RGB, gl.FLOAT, lut.data);
    this.lutSize = lut.size;
  }

  /** Draws one frame of `video` with touch up `smooth` (0 = off), showing the `crop` window. False when the frame was not ready. */
  draw(video: HTMLVideoElement, smooth: number, crop: { x: number; y: number; w: number; h: number }): boolean {
    const gl = this.gl;
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (video.readyState < 2 || !w || !h) return false;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.camTex);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video); } catch { return false; }
    gl.uniform1i(this.u.hasLut, this.hasLut ? 1 : 0);
    gl.uniform1f(this.u.lutSize, this.lutSize);
    gl.uniform1f(this.u.smooth, smooth);
    gl.uniform2f(this.u.texel, 1 / w, 1 / h);
    gl.uniform4f(this.u.crop, crop.x, crop.y, crop.w, crop.h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  }

  dispose(): void {
    this.gl.deleteTexture(this.camTex);
    this.gl.deleteTexture(this.lutTex);
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
