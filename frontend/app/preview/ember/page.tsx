'use client';

import { useEffect, useRef } from 'react';

/**
 * DIRECTION — "Ember"
 * ORANGE IS THE STAR. Dark canvas so it punches, but orange is everywhere it
 * matters: a molten WebGL ember field, a huge orange gradient headline, an
 * orange-glow prompt, orange light bleeding off every edge. Hot, alive, bold.
 */

const EMBER_FRAG = `
precision highp float;
uniform vec2 u_res; uniform float u_time; uniform vec2 u_mouse;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.0-2.0*f);
 return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),u.x),u.y);}
float fbm(vec2 p){float v=0.0,a=0.5;for(int i=0;i<6;i++){v+=a*noise(p);p*=2.0;a*=0.5;}return v;}
void main(){
  vec2 uv=gl_FragCoord.xy/u_res.xy;
  vec2 p=(gl_FragCoord.xy-0.5*u_res.xy)/u_res.y;
  float t=u_time*0.06; vec2 m=(u_mouse-0.5);
  vec2 q=vec2(fbm(p*1.4+t),fbm(p*1.4-t+5.2));
  vec2 r=vec2(fbm(p*1.4+q+m*0.5+t*0.5),fbm(p*1.4+q*1.3-m*0.5));
  float f=fbm(p*1.7+r*1.4);
  // hot orange core -> deep ember -> near black
  vec3 black=vec3(0.03,0.022,0.02);
  vec3 ember=vec3(0.55,0.12,0.0);
  vec3 flame=vec3(1.0,0.42,0.05);
  vec3 hot=vec3(1.0,0.72,0.25);
  vec3 col=mix(black,ember,smoothstep(0.35,0.7,f));
  col=mix(col,flame,smoothstep(0.6,0.92,f+0.1*length(r)));
  // glowing hot spots near the flow folds + cursor
  float spot=smoothstep(0.78,1.0,f+0.15*length(r));
  spot*=smoothstep(1.2,0.0,length(p-m*0.7));
  col=mix(col,hot,spot*0.7);
  // bottom-up ember rise
  col+=flame*(1.0-smoothstep(0.0,0.6,uv.y))*0.10*(0.7+0.3*sin(u_time*0.4));
  col*=1.0-0.55*pow(length(uv-0.5),2.0);
  gl_FragColor=vec4(col,1.0);
}`;
const VERT = `attribute vec2 a_pos;void main(){gl_Position=vec4(a_pos,0.0,1.0);}`;

function EmberField() {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const gl = c.getContext('webgl', { alpha: false }); if (!gl) return;
    const sh = (t: number, s: string) => { const x = gl.createShader(t)!; gl.shaderSource(x, s); gl.compileShader(x); return x; };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, EMBER_FRAG));
    gl.linkProgram(prog); gl.useProgram(prog);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a_pos'); gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const uRes = gl.getUniformLocation(prog, 'u_res'), uTime = gl.getUniformLocation(prog, 'u_time'), uMouse = gl.getUniformLocation(prog, 'u_mouse');
    const mouse = { x: .5, y: .5 }, target = { x: .5, y: .5 };
    const mv = (e: MouseEvent) => { target.x = e.clientX / innerWidth; target.y = 1 - e.clientY / innerHeight; };
    addEventListener('mousemove', mv);
    const dpr = Math.min(devicePixelRatio || 1, 1.75);
    const resize = () => { const w = c.clientWidth * dpr, h = c.clientHeight * dpr; if (c.width !== w || c.height !== h) { c.width = w; c.height = h; gl.viewport(0, 0, w, h); } };
    const ro = new ResizeObserver(resize); ro.observe(c); resize();
    let raf = 0; const t0 = performance.now();
    const draw = (now: number) => {
      mouse.x += (target.x - mouse.x) * .05; mouse.y += (target.y - mouse.y) * .05;
      gl.uniform2f(uRes, c.width, c.height); gl.uniform1f(uTime, (now - t0) / 1000); gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3); raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); removeEventListener('mousemove', mv); ro.disconnect(); };
  }, []);
  return <canvas ref={ref} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />;
}

const INTENTS = ['go live', 'record a podcast', 'make a reel', 'host a call'];

export default function EmberPreview() {
  return (
    <main className="relative min-h-screen overflow-hidden bg-[#0A0604] text-white">
      <EmberField />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#0A0604]/40 via-transparent to-[#0A0604]" />

      <nav className="relative z-10 mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-[#FF7A18] to-[#FF3D00] font-display text-base font-extrabold text-white shadow-[0_0_24px_-2px_rgba(255,90,0,0.8)]">O</span>
          <span className="font-display text-xl font-bold">Opus</span>
        </div>
        <div className="hidden items-center gap-8 font-sans text-sm text-white/55 md:flex">
          <span>Product</span><span>Pricing</span><span>FAQ</span>
        </div>
        <button className="rounded-full bg-gradient-to-r from-[#FF7A18] to-[#FF3D00] px-5 py-2.5 font-sans text-sm font-semibold text-white shadow-[0_0_30px_-6px_rgba(255,90,0,0.9)] transition-transform hover:scale-105">
          Start free
        </button>
      </nav>

      <section className="relative z-10 mx-auto max-w-5xl px-6 pt-20 pb-28 text-center">
        <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-[#FF6A00]/30 bg-[#FF6A00]/10 px-4 py-1.5 font-sans text-xs uppercase tracking-[0.18em] text-[#FFAE6B] backdrop-blur">
          <span className="h-2 w-2 animate-pulse rounded-full bg-[#FF6A00] shadow-[0_0_10px_2px_rgba(255,106,0,0.9)]" />
          the creative command center
        </div>

        <h1 className="font-display text-7xl font-extrabold leading-[0.9] tracking-tight sm:text-[8.5rem]">
          <span className="text-white">Say it.</span>
          <br />
          <span className="bg-gradient-to-b from-[#FFC56B] via-[#FF7A18] to-[#FF3D00] bg-clip-text text-transparent [text-shadow:0_0_80px_rgba(255,90,0,0.35)]">
            Watch it build.
          </span>
        </h1>

        <p className="mx-auto mt-7 max-w-xl font-sans text-lg text-white/65">
          Go live, record in studio quality, and turn it into clips — from one prompt.
          Your whole studio, behind a single sentence.
        </p>

        <div className="mx-auto mt-11 max-w-2xl">
          <div className="group relative flex items-center gap-3 rounded-2xl border border-[#FF6A00]/35 bg-white/[0.04] p-2.5 pl-5 backdrop-blur-xl shadow-[0_0_70px_-12px_rgba(255,90,0,0.7)]">
            <span className="text-lg text-[#FF7A18]">✦</span>
            <input placeholder="What do you want to make?" className="flex-1 bg-transparent font-sans text-base outline-none placeholder:text-white/40" />
            <button className="rounded-xl bg-gradient-to-r from-[#FF7A18] to-[#FF3D00] px-6 py-2.5 font-sans text-sm font-semibold text-white shadow-[0_0_24px_-4px_rgba(255,90,0,0.9)] transition-transform hover:scale-105">
              Create →
            </button>
          </div>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {INTENTS.map((i) => (
              <button key={i} className="rounded-full border border-white/12 bg-white/[0.03] px-4 py-1.5 font-sans text-sm text-white/60 transition-all hover:border-[#FF6A00]/50 hover:text-white">
                {i}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-20 grid grid-cols-1 gap-4 sm:grid-cols-3" style={{ perspective: 1000 }}>
          {[
            { t: 'Go Live', s: 'every platform at once', glow: 'rgba(255,90,0,0.25)' },
            { t: 'Record 4K', s: 'studio-grade, local', glow: 'rgba(255,122,24,0.22)' },
            { t: 'Auto-clips', s: 'reels, ready to post', glow: 'rgba(255,170,80,0.2)' },
          ].map((c) => (
            <div
              key={c.t}
              className="rounded-2xl border border-[#FF6A00]/20 bg-gradient-to-b from-white/[0.05] to-transparent p-5 text-left backdrop-blur-xl"
              style={{ transform: 'rotateX(10deg)', boxShadow: `0 30px 80px -40px ${c.glow}` }}
            >
              <div className="flex items-center justify-between">
                <span className="font-display text-base font-bold">{c.t}</span>
                <span className="h-2 w-2 rounded-full bg-[#FF6A00] shadow-[0_0_8px_1px_rgba(255,106,0,0.8)]" />
              </div>
              <div className="mt-2 font-sans text-xs text-white/55">{c.s}</div>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
