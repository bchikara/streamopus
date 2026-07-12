'use client';

import { useEffect, useRef } from 'react';

/**
 * LivingBackground — a raw-WebGL fragment-shader backdrop (no dependency).
 * A slow, dark fluid field with orange embers that drift, breathe, and lean
 * toward the cursor. Designed to sit behind the hero as the "alive" layer.
 *
 * Falls back gracefully: if WebGL is unavailable it simply renders nothing
 * (the parent's CSS background shows through). Honors prefers-reduced-motion.
 */
const FRAG = `
precision highp float;
uniform vec2 u_res;
uniform float u_time;
uniform vec2 u_mouse;

// hash + value noise
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p);
  vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(hash(i+vec2(0,0)), hash(i+vec2(1,0)), u.x),
             mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), u.x), u.y);
}
float fbm(vec2 p){
  float v = 0.0; float a = 0.5;
  for(int i=0;i<6;i++){ v += a*noise(p); p *= 2.0; a *= 0.5; }
  return v;
}

void main(){
  vec2 uv = gl_FragCoord.xy / u_res.xy;
  vec2 p = (gl_FragCoord.xy - 0.5*u_res.xy) / u_res.y;

  float t = u_time * 0.04;
  vec2 m = (u_mouse - 0.5);

  // domain-warped fbm flow field
  vec2 q = vec2(fbm(p*1.6 + t), fbm(p*1.6 - t + 4.3));
  vec2 r = vec2(fbm(p*1.6 + q + m*0.6 + t*0.5), fbm(p*1.6 + q - m*0.6));
  float f = fbm(p*1.8 + r);

  // near-black chassis
  vec3 ink = vec3(0.039, 0.039, 0.043);
  vec3 inkHi = vec3(0.07, 0.072, 0.085);
  vec3 base = mix(ink, inkHi, smoothstep(0.2, 0.9, f));

  // orange embers concentrated where the flow folds, leaning to the mouse
  float ember = smoothstep(0.62, 0.95, f + 0.12*length(r));
  float dist = length(p - m*0.8);
  ember *= smoothstep(1.1, 0.0, dist);          // brighter near cursor
  vec3 flame = vec3(1.0, 0.40, 0.0);
  vec3 col = base + flame * ember * 0.55;

  // a faint moving orange horizon glow at the bottom
  float horizon = smoothstep(0.0, 0.55, uv.y);
  col += flame * (1.0 - horizon) * 0.06 * (0.6 + 0.4*sin(u_time*0.3));

  // subtle vignette
  col *= 1.0 - 0.5*pow(length(uv-0.5), 2.2);

  gl_FragColor = vec4(col, 1.0);
}
`;

const VERT = `
attribute vec2 a_pos;
void main(){ gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

export function LivingBackground({ className = '' }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const gl = canvas.getContext('webgl', { antialias: false, alpha: false });
    if (!gl) return;

    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, 'u_res');
    const uTime = gl.getUniformLocation(prog, 'u_time');
    const uMouse = gl.getUniformLocation(prog, 'u_mouse');

    const mouse = { x: 0.5, y: 0.5 };
    const target = { x: 0.5, y: 0.5 };
    const onMove = (e: MouseEvent) => {
      target.x = e.clientX / window.innerWidth;
      target.y = 1 - e.clientY / window.innerHeight;
    };
    window.addEventListener('mousemove', onMove);

    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const resize = () => {
      const w = canvas.clientWidth * dpr;
      const h = canvas.clientHeight * dpr;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    let raf = 0;
    const start = performance.now();
    const render = (now: number) => {
      // ease mouse for a fluid lag
      mouse.x += (target.x - mouse.x) * 0.05;
      mouse.y += (target.y - mouse.y) * 0.05;
      const t = reduce ? 8 : (now - start) / 1000;
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, t);
      gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!reduce) raf = requestAnimationFrame(render);
    };
    raf = requestAnimationFrame(render);
    if (reduce) render(start); // single frame

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('mousemove', onMove);
      ro.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}
    />
  );
}
