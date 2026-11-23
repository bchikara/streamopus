import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { API, api } from './editor';

/** Shared by the editor's sound specs: generated sound files, the sound library API and listening to the preview's mix. */

const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

export interface SoundFixtures { dir: string; music: string; ding: string; clicks: string; fakeMp3: string }

/** A 30 s tonal "music" MP3, a 1 s ding WAV, a 30 s click track (12 kHz ticks on every whole second) and an MP4 video named .mp3. */
export function soundFixtures(): SoundFixtures {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-sounds-'));
  const music = path.join(dir, 'E2E music.mp3');
  ff(['-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*330*t)*(0.6+0.4*sin(2*PI*0.5*t))|0.4*sin(2*PI*440*t)*(0.6+0.4*sin(2*PI*0.5*t))':s=48000:d=30", '-c:a', 'libmp3lame', '-b:a', '160k', music]);
  const ding = path.join(dir, 'E2E ding.wav');
  ff(['-f', 'lavfi', '-i', "aevalsrc='0.8*sin(2*PI*1200*t)*exp(-8*t)':s=48000:d=1", '-c:a', 'pcm_s16le', ding]);
  const clicks = path.join(dir, 'E2E clicks.wav');
  ff(['-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*12000*t)*lt(mod(t\\,1)\\,0.004)':s=48000:d=30", '-c:a', 'pcm_s16le', clicks]);
  const fakeMp3 = path.join(dir, 'not really.mp3');
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=160x120:r=10:d=2', '-f', 'lavfi', '-i', 'sine=d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-f', 'mp4', fakeMp3]);
  return { dir, music, ding, clicks, fakeMp3 };
}

export interface LibrarySound { id: string; name: string; src: string; duration: number }

/** Uploads a file to the sound library from the page (its sign-in). */
export const uploadSoundApi = (page: Page, file: string): Promise<{ status: number; sound?: LibrarySound; message?: string }> => page.evaluate(async ([b64, name, base]) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const form = new FormData();
  form.append('name', name);
  form.append('file', new Blob([bytes]), name);
  const r = await fetch(`${base}/api/edit-sounds`, { method: 'POST', credentials: 'include', body: form });
  const body = await r.json().catch(() => ({})) as { sound?: { id: string; name: string; src: string; duration: number }; message?: string };
  return { status: r.status, sound: body.sound, message: body.message };
}, [fs.readFileSync(file).toString('base64'), path.basename(file).replace(/\.\w+$/, ''), API] as const);

/** Deletes library sounds whose names start with `prefix` (they must no longer be used by an edit). */
export async function removeSoundsNamed(page: Page, prefix: string): Promise<void> {
  const list = (await api(page, 'GET', '/api/edit-sounds')).body as unknown as { sounds?: LibrarySound[] } | null;
  for (const s of list?.sounds ?? []) if (s.name.startsWith(prefix)) await api(page, 'DELETE', `/api/edit-sounds/${s.id}`);
}

/**
 * Starts recording the preview's added-sound bus and speech bus in one
 * AudioWorklet (so both share one sample clock). `stopListening` ends it and
 * answers with both as mono (left channel), plus the sample rate.
 */
export const startListening = (page: Page): Promise<void> => page.evaluate(async () => {
  type Taps = { ctx: AudioContext; speech: GainNode; sounds: GainNode; ready: Promise<boolean> };
  const w = window as unknown as { __cuePlayer: { taps(): Taps }; __cueRec?: { node: AudioWorkletNode; a: Float32Array[]; b: Float32Array[] } };
  const taps = w.__cuePlayer.taps();
  await taps.ready;
  const code = "class R extends AudioWorkletProcessor{constructor(){super();this.on=true;this.port.onmessage=()=>{this.on=false}}process(i){if(!this.on)return false;const a=i[0][0],b=i[1][0];this.port.postMessage({a:a?a.slice():new Float32Array(128),b:b?b.slice():new Float32Array(128)});return true}}registerProcessor('cue-rec',R);";
  await taps.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'application/javascript' })));
  const node = new AudioWorkletNode(taps.ctx, 'cue-rec', { numberOfInputs: 2, numberOfOutputs: 1 });
  const rec = { node, a: [] as Float32Array[], b: [] as Float32Array[] };
  node.port.onmessage = (e: MessageEvent<{ a: Float32Array; b: Float32Array }>) => { rec.a.push(e.data.a); rec.b.push(e.data.b); };
  taps.sounds.connect(node, 0, 0);
  taps.speech.connect(node, 0, 1);
  const mute = taps.ctx.createGain();
  mute.gain.value = 0;
  node.connect(mute).connect(taps.ctx.destination);
  w.__cueRec = rec;
});

/** Click onsets (12 kHz or 14 kHz ticks, above any speech) in both recordings, in samples, and the level of the sound bus per 50 ms. */
/** `soundDb[j]` covers samples from `dbStart + j * rate / 20`; windows are lined up with the speech ticks. */
export interface Heard { rate: number; soundClicks: number[]; speechClicks: number[]; soundDb: number[]; dbStart: number }

export const stopListening = (page: Page): Promise<Heard> => page.evaluate(() => {
  const w = window as unknown as { __cuePlayer: { taps(): { ctx: AudioContext; speech: GainNode; sounds: GainNode } }; __cueRec: { node: AudioWorkletNode; a: Float32Array[]; b: Float32Array[] } };
  const rec = w.__cueRec;
  const taps = w.__cuePlayer.taps();
  rec.node.port.postMessage('stop');
  taps.sounds.disconnect(rec.node);
  taps.speech.disconnect(rec.node);
  const join = (parts: Float32Array[]) => { const out = new Float32Array(parts.length * 128); parts.forEach((p, i) => out.set(p, i * 128)); return out; };
  const a = join(rec.a);
  const b = join(rec.b);
  const sr = taps.ctx.sampleRate;
  // RBJ high-pass at 10 kHz: keeps the ticks, drops speech and music.
  const highpass = (x: Float32Array) => {
    const f0 = 10000; const q = 0.707; const w0 = (2 * Math.PI * f0) / sr; const alpha = Math.sin(w0) / (2 * q); const cos = Math.cos(w0);
    const b0 = (1 + cos) / 2; const b1 = -(1 + cos); const b2 = (1 + cos) / 2; const a0 = 1 + alpha; const a1 = -2 * cos; const a2 = 1 - alpha;
    const y = new Float32Array(x.length); let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
    for (let i = 0; i < x.length; i++) { const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
    return y;
  };
  const onsets = (x: Float32Array) => {
    const y = highpass(x);
    let peak = 0; for (const v of y) peak = Math.max(peak, Math.abs(v));
    const thr = Math.max(0.01, peak * 0.3);
    const out: number[] = [];
    let last = -Infinity;
    for (let i = 0; i < y.length; i++) if (Math.abs(y[i]) > thr && i - last > sr * 0.3) { out.push(i); last = i; }
    return out;
  };
  const W = Math.round(sr / 20);
  const speechClicks = onsets(b);
  const dbStart = speechClicks.length ? speechClicks[0] % W : 0;
  const soundDb: number[] = [];
  for (let i = dbStart; i + W <= a.length; i += W) { let s = 0; for (let k = i; k < i + W; k++) s += a[k] * a[k]; soundDb.push(10 * Math.log10(s / W + 1e-20)); }
  return { rate: sr, soundClicks: onsets(a), speechClicks, soundDb, dbStart };
});

/** For each tick in `a`, how far (ms) it is from the nearest tick in `b`. */
export function pairOffsets(a: number[], b: number[], rate: number): number[] {
  return a.map((x) => { let best = Infinity; for (const y of b) if (Math.abs(x - y) < Math.abs(best)) best = x - y; return (best / rate) * 1000; }).filter((ms) => Math.abs(ms) < 400);
}

/** Mono samples of a sound file's left channel at 48 kHz. */
export function decodeLeft(file: string): Float32Array {
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-af', 'pan=mono|c0=c0,aresample=48000', '-f', 'f32le', '-'], { maxBuffer: 512 * 1024 * 1024 });
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}

/** Level per 50 ms window, dB. */
export function windowsDb(x: Float32Array, rate = 48000): number[] {
  const W = Math.round(rate / 20);
  const out: number[] = [];
  for (let i = 0; i + W <= x.length; i += W) { let s = 0; for (let k = i; k < i + W; k++) s += x[k] * x[k]; out.push(10 * Math.log10(s / W + 1e-20)); }
  return out;
}
