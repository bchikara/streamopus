import { keyYuv, spillType, type ChromaKey } from '@/lib/edit/background';

/**
 * The preview's chroma key for an added video (EditOverlay.key): a small WebGL2 program per keyed video drawing
 * each frame see-through where it matches the key colour. Per pixel it is the camera compositor's key
 * (background/compositor.ts; lib/edit/background.ts keyDistance/keyAlpha and despill), which is ffmpeg chromakey's
 * 3x3 chroma distance and despill: the export keys the same video's frames with those filters
 * (backend services/export/overlayMedia.ts keyedScale). Like the compositor, the colour goes through the browser's
 * own video curve (lib/edit/videoTurn.ts) last, so the keyed picture looks as the plain video element would.
 * Output is premultiplied, as a canvas wants it.
 */

const VERT = `#version 300 es
in vec2 p; out vec2 uv; void main() { uv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uVideo, uTurn;
uniform vec2 uTexel, uKeyUV;
uniform float uSim, uSmooth, uSpill;
uniform int uBlue;
in vec2 uv;
out vec4 outColor;
vec3 turn(vec3 c) {
  vec3 t = (clamp(c, 0.0, 1.0) * 255.0 + 0.5) / 256.0;
  return vec3(texture(uTurn, vec2(t.r, 0.5)).r, texture(uTurn, vec2(t.g, 0.5)).r, texture(uTurn, vec2(t.b, 0.5)).r);
}
vec2 chroma(vec3 c) {
  vec3 s = c * 255.0; float y = dot(s, vec3(0.2126, 0.7152, 0.0722));
  return vec2(128.0 + (s.b - y) / 1.8556 * (224.0 / 255.0), 128.0 + (s.r - y) / 1.5748 * (224.0 / 255.0));
}
void main() {
  float diff = 0.0;
  for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
    vec2 d = chroma(texture(uVideo, uv + vec2(float(dx), float(dy)) * uTexel).rgb) - uKeyUV;
    diff += sqrt(dot(d, d) / (255.0 * 255.0 * 2.0));
  }
  diff /= 9.0;
  float a = uSmooth > 0.0001 ? clamp((diff - uSim) / uSmooth, 0.0, 1.0) : step(uSim, diff);
  vec3 c = texture(uVideo, uv).rgb;
  if (uBlue == 1) { float m = max(c.b - (c.r * 0.5 + c.g * 0.5), 0.0); c.b = max(c.b - m * uSpill, 0.0); }
  else { float m = max(c.g - (c.r * 0.5 + c.b * 0.5), 0.0); c.g = max(c.g - m * uSpill, 0.0); }
  outColor = vec4(turn(c) * a, a);
}`;

export interface Keyer { draw: (video: HTMLVideoElement, key: ChromaKey, turn: number[]) => boolean; dispose: () => void }

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
}

/** A keyer drawing into `canvas`, or null when this browser has no WebGL2. */
export function makeKeyer(canvas: HTMLCanvasElement): Keyer | null {
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, preserveDrawingBuffer: true });
  if (!gl) return null;
  const vs = compile(gl, gl.VERTEX_SHADER, VERT);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
  const prog = gl.createProgram();
  if (!vs || !fs || !prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const turnTex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, turnTex);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.activeTexture(gl.TEXTURE0);
  let turnShown: number[] | null = null;
  const loc = (n: string) => gl.getUniformLocation(prog, n);
  return {
    draw(video, key, turn) {
      const w = video.videoWidth;
      const h = video.videoHeight;
      if (!w || !h || video.readyState < 2) return false;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      if (turn !== turnShown) {
        gl.activeTexture(gl.TEXTURE1);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 1, 0, gl.RED, gl.UNSIGNED_BYTE, Uint8Array.from(turn, (v) => Math.round(Math.min(1, Math.max(0, v)) * 255)));
        gl.activeTexture(gl.TEXTURE0);
        turnShown = turn;
      }
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      const [, u, v] = keyYuv(key.color);
      gl.uniform1i(loc('uVideo'), 0);
      gl.uniform1i(loc('uTurn'), 1);
      gl.uniform2f(loc('uTexel'), 1 / w, 1 / h);
      gl.uniform2f(loc('uKeyUV'), u, v);
      gl.uniform1f(loc('uSim'), key.similarity);
      gl.uniform1f(loc('uSmooth'), key.smoothness);
      gl.uniform1f(loc('uSpill'), key.spill);
      gl.uniform1i(loc('uBlue'), spillType(key.color) === 'blue' ? 1 : 0);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return true;
    },
    dispose() { gl.deleteTexture(tex); gl.deleteTexture(turnTex); gl.deleteBuffer(buf); gl.deleteProgram(prog); gl.deleteShader(vs); gl.deleteShader(fs); },
  };
}
