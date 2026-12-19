import type { Track } from 'livekit-client';
import type { TrackProcessor, ProcessorOptions } from 'livekit-client';

/**
 * Real-time green-screen (chroma key) as a LiveKit TrackProcessor.
 *
 * Keys out a chosen color in a WebGL fragment shader and composites a chosen
 * background behind the subject — far lighter than ML segmentation and gives
 * razor-sharp edges WHEN the user actually has a green screen. Params:
 *   keyColor    the screen colour to remove (default green)
 *   similarity  how close a pixel must be to keyColor to be removed (tolerance)
 *   smoothness  feather at the edge of the key
 *   spill       suppress green spill on the subject
 * Background can be an image URL (composited) or null (transparent → black).
 *
 * Compatible with `localVideoTrack.setProcessor(new ChromaKeyProcessor(...))`.
 */

export interface ChromaKeyOptions {
  keyColor?: [number, number, number]; // 0..1 rgb
  similarity?: number; // 0..1
  smoothness?: number; // 0..1
  spill?: number;      // 0..1
  backgroundUrl?: string | null;
}

const FRAME_MS = 33;

const VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 1.0 - (a_pos.y * 0.5 + 0.5));
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

// OBS-style chroma key: distance in chroma (UV) space, feathered alpha, spill fix.
const FRAG = `
precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_cam;
uniform sampler2D u_bg;
uniform bool u_hasBg;
uniform vec3 u_key;
uniform float u_similarity;
uniform float u_smoothness;
uniform float u_spill;

vec2 rgb2uv(vec3 c) {
  return vec2(
    c.r * -0.169 + c.g * -0.331 + c.b * 0.5,
    c.r * 0.5   + c.g * -0.419 + c.b * -0.081
  );
}
void main() {
  vec4 cam = texture2D(u_cam, v_uv);
  vec2 cuv = rgb2uv(cam.rgb);
  vec2 kuv = rgb2uv(u_key);
  float dist = distance(cuv, kuv);
  float alpha = smoothstep(u_similarity, u_similarity + u_smoothness + 0.001, dist);
  // spill suppression: pull green-tinted edges toward grey
  float spillAmt = clamp(1.0 - (dist / max(u_similarity, 0.001)), 0.0, 1.0) * u_spill;
  float grey = dot(cam.rgb, vec3(0.299, 0.587, 0.114));
  vec3 fixedCam = mix(cam.rgb, vec3(grey), spillAmt);
  if (u_hasBg) {
    vec4 bg = texture2D(u_bg, v_uv);
    gl_FragColor = vec4(mix(bg.rgb, fixedCam, alpha), 1.0);
  } else {
    gl_FragColor = vec4(fixedCam, alpha);
  }
}`;

function compile(gl: WebGLRenderingContext, type: number, src: string) {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error('chroma shader: ' + gl.getShaderInfoLog(sh));
  }
  return sh;
}

export class ChromaKeyProcessor implements TrackProcessor<Track.Kind.Video> {
  name = 'chroma-key';
  processedTrack?: MediaStreamTrack;
  /** The camera track being keyed (owned by the LocalVideoTrack, never stopped here). */
  source?: MediaStreamTrack;

  private opts: Required<ChromaKeyOptions>;
  private video = document.createElement('video');
  private canvas = document.createElement('canvas');
  private gl: WebGLRenderingContext | null = null;
  private raf = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private camTex: WebGLTexture | null = null;
  private bgTex: WebGLTexture | null = null;
  private bgReady = false;

  constructor(opts: ChromaKeyOptions = {}) {
    this.opts = {
      keyColor: opts.keyColor ?? [0.0, 0.78, 0.27], // green
      similarity: opts.similarity ?? 0.4,
      smoothness: opts.smoothness ?? 0.08,
      spill: opts.spill ?? 0.5,
      backgroundUrl: opts.backgroundUrl ?? null,
    };
  }

  async init(opts: ProcessorOptions<Track.Kind.Video>): Promise<void> {
    const track = opts.track;
    this.source = track;
    this.video.srcObject = new MediaStream([track]);
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play().catch(() => {});
    const settings = track.getSettings();
    this.canvas.width = settings.width ?? 1280;
    this.canvas.height = settings.height ?? 720;

    const gl = this.canvas.getContext('webgl', { premultipliedAlpha: false, alpha: true });
    if (!gl) throw new Error('WebGL unavailable for chroma key');
    this.gl = gl;

    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    this.uniforms = {
      key: gl.getUniformLocation(prog, 'u_key'),
      similarity: gl.getUniformLocation(prog, 'u_similarity'),
      smoothness: gl.getUniformLocation(prog, 'u_smoothness'),
      spill: gl.getUniformLocation(prog, 'u_spill'),
      hasBg: gl.getUniformLocation(prog, 'u_hasBg'),
      cam: gl.getUniformLocation(prog, 'u_cam'),
      bg: gl.getUniformLocation(prog, 'u_bg'),
    };
    gl.uniform1i(this.uniforms.cam, 0);
    gl.uniform1i(this.uniforms.bg, 1);

    this.camTex = this.makeTex(gl);
    this.bgTex = this.makeTex(gl);
    if (this.opts.backgroundUrl) await this.loadBackground(this.opts.backgroundUrl);

    this.loop();
    this.processedTrack = (this.canvas as HTMLCanvasElement).captureStream(30).getVideoTracks()[0];
  }

  private makeTex(gl: WebGLRenderingContext): WebGLTexture {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  }

  private async loadBackground(url: string): Promise<void> {
    const gl = this.gl;
    if (!gl) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((res) => { img.onload = () => res(); img.onerror = () => res(); img.src = url; });
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); this.bgReady = true; }
    catch { this.bgReady = false; }
  }

  private loop = () => {
    const gl = this.gl;
    if (!gl) return;
    if (this.video.readyState >= 2) {
      gl.uniform3fv(this.uniforms.key, this.opts.keyColor);
      gl.uniform1f(this.uniforms.similarity, this.opts.similarity);
      gl.uniform1f(this.uniforms.smoothness, this.opts.smoothness);
      gl.uniform1f(this.uniforms.spill, this.opts.spill);
      gl.uniform1i(this.uniforms.hasBg, this.bgReady ? 1 : 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.camTex);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.video); } catch { /* not ready */ }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    this.schedule();
  };

  // A hidden tab stops requestAnimationFrame, which would freeze the picture
  // people in the call see; a timer keeps it moving while the tab is in the background.
  private schedule(): void {
    if (typeof document !== 'undefined' && document.hidden) this.timer = setTimeout(this.loop, FRAME_MS);
    else this.raf = requestAnimationFrame(this.loop);
  }

  /** Live-update key/tolerance/background without a full restart. */
  async update(opts: ChromaKeyOptions): Promise<void> {
    Object.assign(this.opts, opts);
    if (opts.backgroundUrl !== undefined) {
      this.bgReady = false;
      if (opts.backgroundUrl) await this.loadBackground(opts.backgroundUrl);
    }
  }

  async restart(opts: ProcessorOptions<Track.Kind.Video>): Promise<void> {
    await this.destroy();
    await this.init(opts);
  }

  async destroy(): Promise<void> {
    cancelAnimationFrame(this.raf);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.processedTrack?.stop();
    this.processedTrack = undefined;
    // The source belongs to the LocalVideoTrack: stopping it here used to kill the camera when green screen was turned off.
    this.video.pause();
    this.video.srcObject = null;
    this.source = undefined;
    this.gl = null;
  }
}
