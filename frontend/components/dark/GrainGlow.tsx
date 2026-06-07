'use client';

import { useEffect, useRef } from 'react';

/**
 * GrainGlow — a tasteful warm shader backdrop for the dark theme (no deps).
 * Deep warm-black with a slow, low-amplitude ember glow that drifts and leans
 * toward the cursor, plus film grain. Research rule: "if the flow is easily
 * noticeable, there's too much of it" — kept subtle. Static frame under
 * prefers-reduced-motion.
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
  float t=u_time*0.025; vec2 m=(u_mouse-0.5);
  // warm near-black base
  vec3 base=vec3(0.039,0.031,0.027);
  // one soft ember bloom, low-amplitude, drifting + leaning to cursor
  vec2 c1=vec2(0.35+0.05*sin(t*1.3)+m.x*0.25, -0.1+0.05*cos(t)+m.y*0.2);
  float g1=smoothstep(0.95,0.0,length(p-c1));
  vec2 c2=vec2(-0.45+0.06*cos(t*0.8), 0.3+0.04*sin(t*1.1));
  float g2=smoothstep(1.1,0.0,length(p-c2));
  float flow=fbm(p*1.2+t);
  vec3 ember=vec3(1.0,0.40,0.05);
  vec3 deep=vec3(0.45,0.12,0.03);
  vec3 col=base;
  col+=ember*g1*0.22*(0.7+0.3*flow);
  col+=deep*g2*0.16;
  // very faint vignette warmth
  col*=1.0-0.35*pow(length(uv-0.5),2.2);
  // film grain
  float gr=hash(uv*u_res.xy*0.5+t*40.0);
  col+=(gr-0.5)*0.025;
  gl_FragColor=vec4(col,1.0);
}`;
const VERT = `attribute vec2 a_pos;void main(){gl_Position=vec4(a_pos,0.0,1.0);}`;

export function GrainGlow({ className = '' }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const gl = c.getContext('webgl', { alpha: false }); if (!gl) return;
    const sh = (ty: number, s: string) => { const x = gl.createShader(ty)!; gl.shaderSource(x, s); gl.compileShader(x); return x; };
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
    let running = true;
    // auto-pause when offscreen
    const io = new IntersectionObserver(([e]) => { running = e.isIntersecting; if (running && !reduce) raf = requestAnimationFrame(draw); });
    io.observe(c);
    const draw = (now: number) => {
      mouse.x += (target.x - mouse.x) * .03; mouse.y += (target.y - mouse.y) * .03;
      gl.uniform2f(uRes, c.width, c.height);
      gl.uniform1f(uTime, reduce ? 5 : (now - t0) / 1000);
      gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (running && !reduce) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('mousemove', mv); ro.disconnect(); io.disconnect(); };
  }, []);
  return <canvas ref={ref} aria-hidden className={`pointer-events-none absolute inset-0 h-full w-full ${className}`} />;
}
