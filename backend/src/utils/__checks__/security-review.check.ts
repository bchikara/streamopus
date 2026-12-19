// Regression checks for the fixes of the security review of 2026-11-25 (docs/security/REVIEW_2026-11-25.md).
//
//   run (from backend/):  npx tsx src/utils/__checks__/security-review.check.ts
//
// Pure rules (client address behind proxies, path containment, Referer parsing, chat and
// media-state payloads, probe refusing playlist readers), the link-preview fetch refusing
// private addresses (fake DNS, nothing leaves the machine), a real ffprobe run on a playlist
// file (refused, never followed), and source scans that keep the rate limiters and the
// socket origin check wired in.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clientAddress } from '../clientIp';
import { isPathInside } from '../pathInside';
import { chatTimestamp, safeHttpUrl } from '../chatPayload';
import { extraSource, isReaction } from '../mediaStatePayload';
import { requestOrigin, isAllowedOrigin } from '../../middleware/origin';
import { parseProbe, probeMedia, SAFE_DEMUXERS } from '../../services/media/probe';
import { fetchPreviewHtml, previewPolicy } from '../../services/linkPreviewFetch';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};
const src = (rel: string): string => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

function pure(): void {
  t('no trusted proxy: the connection address, whatever X-Forwarded-For says', clientAddress('10.0.0.5', '1.2.3.4', 0) === '10.0.0.5');
  t('one trusted proxy: the client it reported', clientAddress('10.0.0.5', '9.9.9.9, 1.2.3.4', 1) === '1.2.3.4');
  t('a spoofed left-most hop is not trusted', clientAddress('10.0.0.5', 'evil, 1.2.3.4', 1) === '1.2.3.4');
  t('more trusted hops than forwarded: the furthest known', clientAddress('10.0.0.5', '1.2.3.4', 5) === '1.2.3.4');
  t('no address at all: unknown', clientAddress(undefined, undefined, 1) === 'unknown');

  const root = path.join(os.tmpdir(), 'uploads');
  t('a file under uploads/ is inside', isPathInside(root, path.join(root, 'a', 'b.mp4')));
  t('a sibling uploads-old/ is not inside', !isPathInside(root, `${root}-old/x.mp4`));
  t('../ out of uploads/ is not inside', !isPathInside(root, path.join(root, '..', 'etc', 'passwd')));

  t('Origin wins over Referer', requestOrigin('https://a.test', 'https://b.test/x') === 'https://a.test');
  t('Referer gives its origin', requestOrigin(undefined, 'https://b.test/x?y=1') === 'https://b.test');
  t('a malformed Referer is foreign, not a crash', requestOrigin(undefined, 'not a url') === 'invalid' && !isAllowedOrigin('invalid'));
  t('an origin that only starts like localhost is refused', !isAllowedOrigin('https://localhost.evil.com'));

  t('chat picture: https kept', safeHttpUrl('https://cdn.test/s.png') === 'https://cdn.test/s.png');
  t('chat picture: javascript: dropped', safeHttpUrl('javascript:alert(1)') === undefined);
  t('chat picture: data: dropped', safeHttpUrl('data:image/svg+xml,<svg/>') === undefined);
  t('chat picture: over-long dropped', safeHttpUrl(`https://a.test/${'x'.repeat(3000)}`) === undefined);
  t('chat time: garbage becomes now', chatTimestamp('x', 1000) === 1000 && chatTimestamp(Number.NaN, 1000) === 1000);
  t('chat time: a sane time is kept', chatTimestamp(1500, 1000) === 1500);

  t('reaction: an emoji passes', isReaction('\u{1F44D}'));
  t('reaction: a long string or object is refused', !isReaction('x'.repeat(200)) && !isReaction({}));
  t('extra source: a valid one passes', extraSource({ sourceId: 's1', sourceName: 'Cam 2', sourceType: 'video' }) !== null);
  t('extra source: unknown kind or huge name refused',
    extraSource({ sourceId: 's1', sourceName: 'x', sourceType: 'script' }) === null
    && extraSource({ sourceId: 's1', sourceName: 'x'.repeat(500), sourceType: 'audio' }) === null);
}

function probeRules(): void {
  const list = SAFE_DEMUXERS.split(',');
  t('ffprobe reader allowlist has no playlist or list readers', !['hls', 'applehttp', 'dash', 'concat', 'ffconcat', 'image2', 'sdp', 'rtsp'].some((d) => list.includes(d)));
  t('ffprobe reader allowlist keeps the common containers', ['mov', 'matroska', 'mp3', 'wav', 'ogg', 'flac', 'aac', 'mpegts', 'avi'].every((d) => list.includes(d)));
  const video = [{ codec_type: 'video', codec_name: 'h264', width: 640, height: 360 }];
  t('a probe that says hls is not a recording', parseProbe({ format: { format_name: 'hls' }, streams: video }) === null);
  t('a probe that says concat is not a recording', parseProbe({ format: { format_name: 'concat' }, streams: video }) === null);
  t('a probe that says mp4 still is', parseProbe({ format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '1' }, streams: video }) !== null);
}

async function playlistFile(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-sec-'));
  const file = path.join(dir, 'upload.m3u8');
  // Segments point at a closed local port: if ffprobe followed them it would try to connect.
  fs.writeFileSync(file, '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nhttp://127.0.0.1:9/seg.ts\n#EXT-X-ENDLIST\n');
  const read = await probeMedia(file, 15_000);
  t('an uploaded HLS playlist is refused as not media', !read.ok && read.reason === 'not-media');
  // The allowlist must not refuse real recordings: an MP4 and a WAV made here still read.
  const mp4 = path.join(dir, 'clip.mp4');
  const wav = path.join(dir, 'clip.wav');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=10:duration=1', '-f', 'lavfi', '-i', 'sine=duration=1', '-shortest', '-pix_fmt', 'yuv420p', mp4]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=duration=1', wav]);
  const v = await probeMedia(mp4, 15_000);
  const a = await probeMedia(wav, 15_000);
  t('an MP4 still reads as video', v.ok && v.probe.kind === 'video');
  t('a WAV still reads as audio', a.ok && a.probe.kind === 'audio');
  fs.rmSync(dir, { recursive: true, force: true });
}

async function previewFetch(): Promise<void> {
  const fake = (address: string) => ({ ...previewPolicy(), lookup: async () => [{ address, family: 4 as const }] });
  t('link preview: a name resolving to the metadata address is refused', (await fetchPreviewHtml('http://metadata.test/latest/', fake('169.254.169.254'))) === null);
  t('link preview: a name resolving to loopback is refused', (await fetchPreviewHtml('http://intranet.test/', fake('127.0.0.1'))) === null);
  t('link preview: a non-web port is refused', (await fetchPreviewHtml('http://example.test:6379/', fake('93.184.216.34'))) === null);
  t('link preview: a non-http scheme is refused', (await fetchPreviewHtml('file:///etc/passwd', fake('93.184.216.34'))) === null);
  t('link preview service no longer calls axios directly', !/from 'axios'/.test(src('services/linkPreviewService.ts')) && /fetchPreviewHtml/.test(src('services/linkPreviewService.ts')));
}

function wiring(): void {
  t('podcast feed router is rate limited', /podcastFeedRouter\.use\(publicFileLimiter\)/.test(src('routes/podcastRoutes.ts')));
  t('poster frame route is rate limited', /'\/thumbnail\/:recordingId', publicFileLimiter/.test(src('routes/streamRoutes.ts')));
  t('designer cover route is rate limited', /'\/file\/:name', publicFileLimiter/.test(src('routes/thumbnailRoutes.ts')));
  t('egress health POST is rate limited', /'\/egress\/health', egressHealthLimiter/.test(src('routes/livekitRoutes.ts')));
  t('invite accept is rate limited', /'\/invites\/:token\/accept', sessionEntryIpLimiter/.test(src('routes/workspaceRoutes.ts')));
  t('quote preview is rate limited', /'\/preview', protect, editorLimiter/.test(src('routes/quoteRoutes.ts')));
  const sock = src('services/socketService.ts');
  t('socket.io checks the origin of WebSocket upgrades', /allowRequest:/.test(sock) && /isAllowedOrigin/.test(sock) && !/process\.env\.FRONTEND_URL/.test(sock));
  t('overlay socket counts failures per real client address', /clientAddress\(/.test(src('socket/overlaySocket.ts')));
  t('chat never stores a client-sent link preview', !/linkPreview: data\.linkPreview/.test(src('socket/handlers/chatHandlers.ts')));
  // The crew and presenter rooms at once (services/crewRoom.ts dropFromCrew), the studio room after the grace.
  t('a removed person leaves the studio rooms', /dropFromCrew\(io, sessionId, userId/.test(src('socket/handlers/moderationHandlers.ts')) && /x\.leave\(`studio:\$\{sessionId\}`\)/.test(src('socket/handlers/moderationHandlers.ts')));
}

async function main(): Promise<void> {
  pure();
  probeRules();
  await playlistFile();
  await previewFetch();
  wiring();
  process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
  process.exit(failed ? 1 : 0);
}

void main();
