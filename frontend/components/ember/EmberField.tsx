'use client';

import { useEffect, useRef } from 'react';

/**
 * EmberField — a molten WebGL ember/smoke field (no dependency). Hot orange
 * core fading through deep ember to near-black, flowing and reacting to the
 * cursor. The signature "alive" layer of the Ember design language.
 *
 * `intensity` scales how hot/bright the field reads (0.6 subtle … 1.4 furnace).
 * Honors prefers-reduced-motion (renders a single still frame).
 */
const FRAG = `
precision highp float;
uniform vec2 u_res; uniform float u_time; uniform vec2 u_mouse; uniform float u_intensity;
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
  vec3 black=vec3(0.03,0.022,0.02);
  vec3 ember=vec3(0.55,0.12,0.0);
  vec3 flame=vec3(1.0,0.42,0.05);
  vec3 hot=vec3(1.0,0.72,0.25);
  vec3 col=mix(black,ember,smoothstep(0.35,0.7,f));
  col=mix(col,flame,smoothstep(0.6,0.92,f+0.1*length(r)));
  float spot=smoothstep(0.78,1.0,f+0.15*length(r));
  spot*=smoothstep(1.2,0.0,length(p-m*0.7));
  col=mix(col,hot,spot*0.7*u_intensity);
  col+=flame*(1.0-smoothstep(0.0,0.6,uv.y))*0.10*u_intensity*(0.7+0.3*sin(u_time*0.4));
  col*=1.0-0.55*pow(length(uv-0.5),2.0);
  gl_FragColor=vec4(col*u_intensity,1.0);
}`;
const VERT = `attribute vec2 a_pos;void main(){gl_Position=vec4(a_pos,0.0,1.0);}`;

export function EmberField({ intensity = 1, className = '' }: { intensity?: number; className?: string }) {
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
    const uInt = gl.getUniformLocation(prog, 'u_intensity');
    const mouse = { x: .5, y: .5 }, target = { x: .5, y: .5 };
    const mv = (e: MouseEvent) => { target.x = e.clientX / window.innerWidth; target.y = 1 - e.clientY / window.innerHeight; };
    window.addEventListener('mousemove', mv);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const resize = () => { const w = c.clientWidth * dpr, h = c.clientHeight * dpr; if (c.width !== w || c.height !== h) { c.width = w; c.height = h; gl.viewport(0, 0, w, h); } };
    const ro = new ResizeObserver(resize); ro.observe(c); resize();
    let raf = 0; const t0 = performance.now();
    const draw = (now: number) => {
      mouse.x += (target.x - mouse.x) * .05; mouse.y += (target.y - mouse.y) * .05;
      gl.uniform2f(uRes, c.width, c.height);
      gl.uniform1f(uTime, reduce ? 6 : (now - t0) / 1000);
      gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.uniform1f(uInt, intensity);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('mousemove', mv); ro.disconnect(); };
  }, [intensity]);
  return <canvas ref={ref} aria-hidden className={`pointer-events-none absolute inset-0 h-full w-full ${className}`} />;
}
