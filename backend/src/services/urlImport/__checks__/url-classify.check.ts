// Standalone check for what a pasted link is and whether a download looks like a recording
// (services/urlImport/urlClassify.ts, sniff.ts).
//
//   run (from backend/):  npx tsx src/services/urlImport/__checks__/url-classify.check.ts
//
// Asserts: direct file links pass with a file name; YouTube and Vimeo pages (every host form) are refused with
// the plain "download the original first" reason and nothing is fetched; Dropbox and Drive share pages become
// direct download links; non-web schemes, credentials and non-media extensions are refused; Content-Type and
// first bytes tell a file from a web page.

import { classifyImportUrl } from '../urlClassify';
import { contentKind, judgeStart, NOT_A_RECORDING, PAGE_NOT_FILE, sniffMagic } from '../sniff';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${extra !== undefined ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

const file = (u: string) => { const v = classifyImportUrl(u); return v.kind === 'file' ? v : null; };
const kind = (u: unknown) => classifyImportUrl(u).kind;

t('cdn mp4', file('https://cdn.example.org/media/Episode%2012.mp4')?.name === 'Episode 12.mp4');
t('http mp3', file('http://files.example.org/a/b/talk.mp3')?.name === 'talk.mp3');
t('no extension still a file', kind('https://cdn.example.org/v/abc123') === 'file');
t('query kept', file('https://cdn.example.org/a.mov?sig=xyz&e=1')?.url === 'https://cdn.example.org/a.mov?sig=xyz&e=1');
t('fragment dropped', file('https://cdn.example.org/a.webm#t=10')?.url === 'https://cdn.example.org/a.webm');
t('no path gets a name', file('https://cdn.example.org')?.name === 'File from cdn.example.org');

const pages = [
  'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com/shorts/abc', 'https://m.youtube.com/watch?v=x', 'https://youtu.be/dQw4w9WgXcQ',
  'https://music.youtube.com/watch?v=x', 'https://www.youtube-nocookie.com/embed/x', 'https://vimeo.com/76979871', 'https://player.vimeo.com/video/76979871',
  'https://www.tiktok.com/@a/video/1', 'https://www.instagram.com/reel/x/', 'https://x.com/a/status/1',
];
for (const p of pages) t(`page refused ${p}`, kind(p) === 'page');
const yt = classifyImportUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
t('youtube reason says download the original', yt.kind === 'page' && yt.site === 'YouTube' && /can't be imported/.test(yt.message) && /Download the original file first/.test(yt.message), yt);
const vm = classifyImportUrl('https://vimeo.com/76979871');
t('vimeo named in its reason', vm.kind === 'page' && vm.site === 'Vimeo' && vm.message.startsWith('Vimeo page links'), vm);
t('lookalike host is not youtube', kind('https://notyoutube.com/v.mp4') === 'file');
t('youtube in the path is not youtube', kind('https://cdn.example.org/youtube.com/v.mp4') === 'file');

const dbx = file('https://www.dropbox.com/scl/fi/abc123/show.mp4?rlkey=k&dl=0');
t('dropbox share becomes dl=1', dbx !== null && new URL(dbx.url).searchParams.get('dl') === '1' && new URL(dbx.url).searchParams.get('rlkey') === 'k', dbx);
t('dropbox name kept', dbx?.name === 'show.mp4');
const old = file('https://www.dropbox.com/s/xyz/a.wav?raw=1');
t('old dropbox share: raw dropped, dl=1', old !== null && !old.url.includes('raw=') && old.url.includes('dl=1'), old);
const drive = file('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing');
t('drive share becomes uc download', drive?.url === 'https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOp', drive);

for (const bad of ['', '   ', 'not a link', 'ftp://files.example.org/a.mp4', 'file:///etc/passwd', 'javascript:alert(1)', 'data:video/mp4;base64,AAAA', `https://a.example/${'x'.repeat(2100)}`]) t(`invalid ${bad.slice(0, 40)}`, kind(bad) === 'invalid');
t('object refused', kind({ $ne: null }) === 'invalid');
t('credentials refused', kind('https://u:p@cdn.example.org/a.mp4') === 'invalid');
for (const ext of ['pdf', 'jpg', 'png', 'zip', 'html', 'docx']) t(`.${ext} refused`, kind(`https://cdn.example.org/a.${ext}`) === 'invalid');

const bytes = (...xs: Array<number | string>) => Uint8Array.from(xs.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])));
t('mp4 magic', sniffMagic(bytes(0, 0, 0, 0x20, 'ftypisom', 0, 0)) === 'mp4');
t('mov magic', sniffMagic(bytes(0, 0, 0, 0x14, 'ftypqt  ', 0, 0)) === 'mp4');
t('webm magic', sniffMagic(bytes(0x1a, 0x45, 0xdf, 0xa3, 0x9f)) === 'webm');
t('wav magic', sniffMagic(bytes('RIFF', 0, 0, 0, 0, 'WAVEfmt ')) === 'wav');
t('mp3 id3 magic', sniffMagic(bytes('ID3', 4, 0)) === 'mp3');
t('mp3 frame magic', sniffMagic(bytes(0xff, 0xfb, 0x90)) === 'mp3');
t('aac adts magic', sniffMagic(bytes(0xff, 0xf1, 0x50)) === 'aac');
t('ogg magic', sniffMagic(bytes('OggS', 0)) === 'ogg');
t('html sniffed', sniffMagic(bytes('\n  <!DOCTYPE html><html>')) === 'html');
t('html tag sniffed', sniffMagic(bytes('<html lang="en">')) === 'html');

t('content video/mp4 is media', contentKind('video/mp4') === 'media');
t('content audio/mpeg; charset is media', contentKind('audio/mpeg; charset=binary') === 'media');
t('content octet-stream unknown', contentKind('application/octet-stream') === 'unknown');
t('content text/html is a page', contentKind('text/html; charset=utf-8') === 'page');
t('content json is other', contentKind('application/json') === 'other');

t('mp4 bytes with octet-stream pass', judgeStart('application/octet-stream', bytes(0, 0, 0, 0x20, 'ftypisom')) === null);
t('mp4 bytes even with text/html pass (bytes win)', judgeStart('text/html', bytes(0, 0, 0, 0x20, 'ftypisom')) === null);
t('html bytes with video type refused as a page', judgeStart('video/mp4', bytes('<!doctype html>')) === PAGE_NOT_FILE);
t('drive confirm page refused', judgeStart('text/html; charset=utf-8', bytes('<html><head><title>Google Drive')) === PAGE_NOT_FILE);
t('unknown bytes with video type pass to ffprobe', judgeStart('video/mp2t', bytes(0x47, 0x40, 0x11)) === null);
t('unknown bytes with json refused', judgeStart('application/json', bytes('{"a":1}')) === NOT_A_RECORDING);

process.stdout.write(`${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
