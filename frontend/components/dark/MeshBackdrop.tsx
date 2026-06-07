'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * MeshBackdrop — perf-capped WebGL flowing-mesh aurora (variant B).
 *
 * The "Stripe look": an organic, noise-driven lime glow that genuinely flows,
 * which CSS gradients can't reproduce. Raw WebGL (no Three.js), ~one fragment
 * shader doing layered value-noise. Strict single-accent discipline: lime
 * (#C7F000) on warm near-black, whisper intensity.
 *
 * Research-backed perf caps (all verified):
 *  - Offscreen pause via IntersectionObserver (Stripe's ScrollObserver pattern).
 *  - DPR clamped to ≤1.5 (a full-bleed blurry glow doesn't need retina).
 *  - FPS capped (~30) — the motion is slow, 60fps buys nothing here.
 *  - prefers-reduced-motion OR no-WebGL → render nothing; the CSS fallback
 *    layer below shows through (no scaling/panning vestibular trigger).
 */

const FRAG = `
precision mediump float;
uniform vec2 u_res;
uniform float u_time;

// cheap value noise + fbm
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1.0,0.0)), u.x),
             mix(hash(i+vec2(0.0,1.0)), hash(i+vec2(1.0,1.0)), u.x), u.y);
}
float fbm(vec2 p){
  float v = 0.0, a = 0.5;
  for(int i=0;i<4;i++){ v += a*noise(p); p *= 2.0; a *= 0.5; }
  return v;
}

void main(){
  vec2 uv = gl_FragCoord.xy / u_res.xy;
  float agg = uv.y * u_res.y / u_res.x; // aspect-correct
  vec2 q = vec2(uv.x, agg);

  float t = u_time * 0.04;
  // domain-warped flow field, biased toward the upper-center focal area
  float n = fbm(q * 2.4 + vec2(t, t * 0.6) + fbm(q * 1.3 - t) );
  float focus = smoothstep(0.95, 0.15, distance(uv, vec2(0.42, 0.30)));

  // lime, very low alpha — "whisper". warm near-black base.
  vec3 base = vec3(0.039, 0.031, 0.027);
  vec3 lime = vec3(0.78, 0.94, 0.0);
  float glow = pow(n, 1.6) * focus * 0.16;
  vec3 col = base + lime * glow;

  // faint cool wash up top so it isn't muddy
  col += vec3(0.04, 0.05, 0.055) * smoothstep(0.55, 0.0, uv.y) * 0.12;

  gl_FragColor = vec4(col, 1.0);
}
`;

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

function compile(gl: WebGLRenderingContext, type: number, src: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  return s;
}

export function MeshBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [active, setActive] = useState(true); // false → CSS fallback shows

  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const canvas = canvasRef.current;
    if (reduce || !canvas) { setActive(false); return; }

    const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
    if (!gl) { setActive(false); return; }

    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { setActive(false); return; }
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, 'u_res');
    const uTime = gl.getUniformLocation(prog, 'u_time');

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const resize = () => {
      const w = Math.floor(canvas.clientWidth * dpr);
      const h = Math.floor(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w; canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    // perf caps: offscreen pause + ~30fps cap
    let raf = 0;
    let visible = true;
    let last = 0;
    const FRAME_MS = 1000 / 30;
    const t0 = performance.now();

    const render = (now: number) => {
      raf = requestAnimationFrame(render);
      if (!visible || document.hidden) return;
      if (now - last < FRAME_MS) return;
      last = now;
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, (now - t0) / 1000);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    raf = requestAnimationFrame(render);

    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
    io.observe(canvas);

    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); };
  }, []);

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* CSS fallback base — also the warm near-black floor under the canvas */}
      <div
        className="absolute inset-0"
        style={{
          background: active
            ? '#0A0807'
            : 'radial-gradient(58% 44% at 42% 30%, rgba(199,240,0,0.06) 0%, rgba(120,150,40,0.03) 38%, #0A0807 72%), linear-gradient(180deg, #080A09 0%, #0A0807 60%)',
        }}
      />

      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" style={{ opacity: active ? 1 : 0 }} />

      {/* film grain — kills banding on dark */}
      <div
        className="absolute inset-0 opacity-[0.022] mix-blend-overlay"
        style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")" }}
      />
      {/* corner vignette */}
      <div
        className="absolute inset-0"
        style={{ background: 'radial-gradient(120% 120% at 50% 45%, transparent 55%, rgba(0,0,0,0.32) 100%)' }}
      />
    </div>
  );
}
