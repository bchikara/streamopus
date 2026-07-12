'use client';

import { useEffect, useRef } from 'react';

/**
 * PaperBackground — a calm, alive backdrop for the light "warm paper + ink"
 * theme. Three layered, deliberately SUBTLE elements (no neon, no glow):
 *   1. a soft warm-ink WebGL aurora that drifts and leans toward the cursor
 *   2. a fine animated dot-mesh that breathes
 *   3. slow drifting blurred warm shapes (CSS)
 * Everything stays low-contrast so it reads as texture, never decoration.
 */

const FRAG = `
precision highp float;
uniform vec2 u_res; uniform float u_time; uniform vec2 u_mouse;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.0-2.0*f);
 return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),u.x),u.y);}
float fbm(vec2 p){float v=0.0,a=0.5;for(int i=0;i<5;i++){v+=a*noise(p);p*=2.0;a*=0.5;}return v;}
void main(){
  vec2 uv=gl_FragCoord.xy/u_res.xy;
  vec2 p=(gl_FragCoord.xy-0.5*u_res.xy)/u_res.y;
  float t=u_time*0.03; vec2 m=(u_mouse-0.5);
  vec2 q=vec2(fbm(p*1.1+t),fbm(p*1.1-t+3.0));
  vec2 r=vec2(fbm(p*1.1+q+m*0.4+t*0.4),fbm(p*1.1+q-m*0.4));
  float f=fbm(p*1.3+r);
  // warm paper base; gentle clay / dusty-rose / sand washes — all light & soft
  vec3 paper=vec3(0.960,0.937,0.890);     // #F5EFE3 cream
  vec3 clay =vec3(0.901,0.815,0.741);     // warm sand
  vec3 rose =vec3(0.905,0.835,0.815);     // dusty rose
  vec3 sage =vec3(0.866,0.878,0.823);     // soft sage
  vec3 col=mix(paper,clay,smoothstep(0.35,0.85,f)*0.6);
  col=mix(col,rose,smoothstep(0.55,0.95,f+0.1*r.x)*0.45);
  col=mix(col,sage,smoothstep(0.5,0.9,fbm(p*0.8-t))*0.30);
  // faint warm pooling near the cursor
  col=mix(col,clay,smoothstep(0.9,0.0,length(p-m*0.6))*0.18);
  gl_FragColor=vec4(col,1.0);
}`;
const VERT = `attribute vec2 a_pos;void main(){gl_Position=vec4(a_pos,0.0,1.0);}`;

function Aurora() {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const gl = c.getContext('webgl', { alpha: false }); if (!gl) return;
    const sh = (t: number, s: string) => { const x = gl.createShader(t)!; gl.shaderSource(x, s); gl.compileShader(x); return x; };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog); gl.useProgram(prog);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a_pos'); gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const uRes = gl.getUniformLocation(prog, 'u_res');
    const uTime = gl.getUniformLocation(prog, 'u_time');
    const uMouse = gl.getUniformLocation(prog, 'u_mouse');
    const mouse = { x: .5, y: .5 }, target = { x: .5, y: .5 };
    const mv = (e: MouseEvent) => { target.x = e.clientX / window.innerWidth; target.y = 1 - e.clientY / window.innerHeight; };
    window.addEventListener('mousemove', mv);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const resize = () => { const w = c.clientWidth * dpr, h = c.clientHeight * dpr; if (c.width !== w || c.height !== h) { c.width = w; c.height = h; gl.viewport(0, 0, w, h); } };
    const ro = new ResizeObserver(resize); ro.observe(c); resize();
    let raf = 0; const t0 = performance.now();
    const draw = (now: number) => {
      mouse.x += (target.x - mouse.x) * .04; mouse.y += (target.y - mouse.y) * .04;
      gl.uniform2f(uRes, c.width, c.height);
      gl.uniform1f(uTime, reduce ? 4 : (now - t0) / 1000);
      gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('mousemove', mv); ro.disconnect(); };
  }, []);
  return <canvas ref={ref} aria-hidden className="absolute inset-0 h-full w-full" />;
}

export function PaperBackground() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {/* 1 — soft warm ink aurora */}
      <Aurora />
      {/* 3 — slow drifting blurred warm shapes */}
      <div className="absolute -left-32 top-10 h-[28rem] w-[28rem] rounded-full bg-[#D9A88C]/30 blur-[120px] animate-[float_14s_ease-in-out_infinite]" />
      <div className="absolute right-[-8rem] top-1/3 h-[24rem] w-[24rem] rounded-full bg-[#C9B59C]/30 blur-[120px] animate-[float_18s_ease-in-out_infinite]" />
      {/* 2 — fine animated dot-mesh (CSS), barely-there */}
      <div
        className="absolute inset-0 opacity-[0.5] animate-[float_22s_ease-in-out_infinite]"
        style={{
          backgroundImage: 'radial-gradient(circle, rgba(26,19,15,0.10) 1px, transparent 1px)',
          backgroundSize: '26px 26px',
          maskImage: 'radial-gradient(ellipse 80% 60% at 50% 40%, black 30%, transparent 80%)',
          WebkitMaskImage: 'radial-gradient(ellipse 80% 60% at 50% 40%, black 30%, transparent 80%)',
        }}
      />
      {/* subtle paper grain to avoid flatness */}
      <div
        className="absolute inset-0 opacity-[0.04] mix-blend-multiply"
        style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")" }}
      />
    </div>
  );
}
