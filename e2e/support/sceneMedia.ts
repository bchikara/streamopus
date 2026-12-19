import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Every file a scene source can be given, made on the spot with ffmpeg and
 * ImageMagick (both on the dev machines and in CI's image): each image and
 * video type, sound files, a PDF of slides, files near and over the size
 * caps, and files that lie about their type.
 */

const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
/** ImageMagick 7 is `magick` (Homebrew); Ubuntu's ImageMagick 6 (CI) is `convert`, same arguments. */
const MAGICK = spawnSync('magick', ['-version']).status === 0 ? 'magick' : 'convert';
const magick = (args: string[]) => execFileSync(MAGICK, args);

/** Appends an MP4 `free` box so a valid video reaches an exact size (players skip `free`). */
function padMp4(src: string, out: string, bytes: number): void {
  const head = fs.readFileSync(src);
  const pad = bytes - head.length;
  const box = Buffer.alloc(8);
  box.writeUInt32BE(pad, 0);
  box.write('free', 4, 'latin1');
  const fd = fs.openSync(out, 'w');
  fs.writeSync(fd, head);
  fs.writeSync(fd, box);
  fs.ftruncateSync(fd, bytes);
  fs.closeSync(fd);
}

export interface SceneMedia {
  dir: string;
  png: string; jpg: string; gif: string; webp: string; svg: string;
  mp4: string; webm: string; movHevc: string; mp4Near: string; mp4Over: string; imageOver: string;
  mp3: string; wav: string; m4a: string;
  pdf: string; pptx: string; textAsPng: string; videoAsMp3: string;
}

export function sceneMedia(): SceneMedia {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-scene-media-'));
  const p = (n: string) => path.join(dir, n);
  const m = {} as SceneMedia;
  m.dir = dir;
  m.png = p('E2E logo.png'); magick(['-size', '320x180', 'xc:#FF6600', m.png]);
  m.jpg = p('E2E photo.jpg'); magick(['-size', '320x180', 'gradient:#0A0A0A-#FF6600', m.jpg]);
  m.gif = p('E2E anim.gif'); magick(['-delay', '20', '-size', '160x90', 'xc:red', 'xc:blue', 'xc:lime', '-loop', '0', m.gif]);
  m.webp = p('E2E pic.webp'); magick(['-size', '320x180', 'xc:#3366FF', m.webp]);
  m.svg = p('E2E badge.svg'); fs.writeFileSync(m.svg, '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" rx="20" fill="#FF6600"/></svg>');
  m.mp4 = p('E2E clip.mp4');
  ff(['-f', 'lavfi', '-i', 'testsrc=s=640x360:r=25:d=3', '-f', 'lavfi', '-i', 'sine=f=1000:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', m.mp4]);
  m.webm = p('E2E clip.webm');
  ff(['-f', 'lavfi', '-i', 'testsrc=s=640x360:r=25:d=3', '-f', 'lavfi', '-i', 'sine=f=1000:d=3', '-c:v', 'libvpx-vp9', '-b:v', '300k', '-c:a', 'libopus', '-shortest', m.webm]);
  m.movHevc = p('E2E iphone.mov');
  ff(['-f', 'lavfi', '-i', 'testsrc=s=640x360:r=25:d=2', '-c:v', 'libx265', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p', '-x265-params', 'log-level=error', m.movHevc]);
  m.mp4Near = p('E2E near limit.mp4'); padMp4(m.mp4, m.mp4Near, 95 * 1024 * 1024);
  m.mp4Over = p('E2E over limit.mp4'); padMp4(m.mp4, m.mp4Over, 101 * 1024 * 1024);
  m.imageOver = p('E2E huge.png'); magick(['-size', '2000x2000', 'xc:', '+noise', 'Random', m.imageOver]);
  m.mp3 = p('E2E jingle.mp3'); ff(['-f', 'lavfi', '-i', 'sine=f=1000:d=4', '-c:a', 'libmp3lame', '-b:a', '128k', m.mp3]);
  m.wav = p('E2E sting.wav'); ff(['-f', 'lavfi', '-i', 'sine=f=1000:d=2', '-c:a', 'pcm_s16le', m.wav]);
  m.m4a = p('E2E voice.m4a'); ff(['-f', 'lavfi', '-i', 'sine=f=1000:d=3', '-c:a', 'aac', m.m4a]);
  const pages = [1, 2, 3].map((n) => { const f = p(`page${n}.png`); magick(['-size', '1280x720', `xc:${['#FF6600', '#0A0A0A', '#3366FF'][n - 1]}`, f]); return f; });
  m.pdf = p('E2E deck.pdf'); magick([...pages, m.pdf]);
  m.pptx = p('E2E deck.pptx'); fs.writeFileSync(m.pptx, Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(200)]));
  m.textAsPng = p('not an image.png'); fs.writeFileSync(m.textAsPng, 'this is plain text, not a picture\n'.repeat(20));
  m.videoAsMp3 = p('not a song.mp3'); fs.copyFileSync(m.mp4, m.videoAsMp3);
  return m;
}
