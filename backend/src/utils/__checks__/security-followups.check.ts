// Regression checks for the follow-ups of the security review of 2026-11-25
// (docs/security/REVIEW_2026-11-25.md: M2 LiveKit, M5 watch secret, M6 ffmpeg
// protocols, L11/L12 salt and feed links, L13 /uploads, L14 link approvals,
// L15 meeting transcripts, streamService size).
//
//   run (from backend/):  npx tsx src/utils/__checks__/security-followups.check.ts
//
// Pure rules, two tiny real ffprobe runs (a local file opens, a data: input is
// refused by the allowlist), and source scans that keep the wiring in place.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffArgs, protocolsFor } from '../ffmpegInput';
import { mayReadUpload, speechFileName, uploadRule } from '../uploadsAccess';
import { browserKeyOf, decidedCookieValue, linkDecisionVerdict, MAX_PER_SOURCE, sourceOf } from '../linkDecisionGuard';
import { hashWatchToken, watchToken } from '../watchToken';
import { legacyWatchSecretOf, podcastStatsSaltOf, publicBaseOf, secretWarnings, watchSecretOf } from '../../config/secrets';
import { altHashFor } from '../../services/watchTokenMigration';
import { inMeetingRecord, overlaps } from '../../services/meetingReaders';
import { keepOutSchedule, LIVEKIT_TOKEN_TTL_SECONDS, wasRemoved } from '../../services/livekitKick';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};
const SRC = path.join(__dirname, '..', '..');
const src = (rel: string): string => fs.readFileSync(path.join(SRC, rel), 'utf8');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== '__checks__') walk(p, out); } else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
}

function livekit(): void {
  t('LiveKit tokens live 15 minutes', LIVEKIT_TOKEN_TTL_SECONDS === 900);
  const plan = keepOutSchedule();
  t('a removed person is taken out first after the grace', plan[0] === 15_000);
  t('and again past the life of any token they hold', plan[plan.length - 1] >= LIVEKIT_TOKEN_TTL_SECONDS * 1000);
  t('the passes are in order, at most ~2 minutes apart', plan.every((v, i) => i === 0 || (v > plan[i - 1] && v - plan[i - 1] <= 125_000)));
  t('removed: refused', wasRemoved({ removed: ['a'.repeat(24)] }, 'a'.repeat(24)));
  t('not removed: allowed', !wasRemoved({ removed: [] }, 'a'.repeat(24)) && !wasRemoved({}, 'b'));
  const ctl = src('controllers/livekitController.ts');
  t('token TTL comes from the constant, never 6h', ctl.includes('ttl: LIVEKIT_TOKEN_TTL_SECONDS') && !ctl.includes("'6h'"));
  t('the token route refuses a removed person', /wasRemoved\(access\.session/.test(ctl));
  t('remove keeps the person out of the video rooms', src('socket/handlers/moderationHandlers.ts').includes('keepOutOfRooms(sessionId, userId'));
  t('removal covers breakout rooms too', src('services/livekitKick.ts').includes('breakoutRoomName(sessionId, r.id)'));
}

function uploads(): void {
  const me = 'a'.repeat(24);
  const other = 'b'.repeat(24);
  t('backgrounds are public', mayReadUpload(uploadRule('backgrounds/3f2a-1.png'), undefined));
  t('incoming files are never served', uploadRule('incoming/x.webm') === null && !mayReadUpload(uploadRule('incoming/x.webm'), me));
  t('extracted sound and thumbnails are never served', uploadRule('audio/rec_123.mp3') === null && uploadRule('thumbnails/thumb_x.jpg') === null);
  t('nested paths and dot files are refused', uploadRule('backgrounds/a/b.png') === null && uploadRule('backgrounds/.env') === null && uploadRule('backgrounds/..') === null);
  t('own AI voice: only its maker', mayReadUpload(uploadRule(`audio/u${me}_v1_x.wav`), me) && !mayReadUpload(uploadRule(`audio/u${me}_v1_x.wav`), other));
  t('own AI voice: not signed out', !mayReadUpload(uploadRule(`audio/u${me}_v1_x.wav`), undefined));
  t('voice samples: anyone signed in', mayReadUpload(uploadRule('audio/preview_v1_x.wav'), other) && !mayReadUpload(uploadRule('audio/preview_v1_x.wav'), undefined));
  t('speech files are named for their maker', speechFileName('v1', 'id', '.wav', me) === `u${me}_v1_id.wav`);
  t('speech file names cannot climb out of the folder', !speechFileName('../../x', 'id', '.wav', null).includes('/') && speechFileName('v', 'id', '.sh/../x', null).endsWith('.wav'));
  const server = src('server.ts');
  t('the uploads folder is not served whole', !/express\.static\(\s*'uploads'/.test(server) && server.includes("app.use('/uploads', uploadsFiles)"));
  t('AI voice records who asked', src('controllers/voiceController.ts').includes('ownerId: req.user?.userId'));
}

function meetings(): void {
  const m = { startedAt: new Date(1000), endedAt: new Date(5000) };
  t('in the room during the meeting: a reader', overlaps(m, [{ joinedAt: new Date(2000), leftAt: new Date(3000) }]));
  t('joined before, still there: a reader', overlaps(m, [{ joinedAt: new Date(500) }]));
  t('left before it started: not a reader', !overlaps(m, [{ joinedAt: new Date(100), leftAt: new Date(900) }]));
  t('came after it ended: not a reader', !overlaps(m, [{ joinedAt: new Date(6000) }]));
  t('running meeting counts until now', overlaps({ startedAt: new Date(1000) }, [{ joinedAt: new Date(9000) }], 10_000));
  t('speakers and opted-out people were in it', inMeetingRecord({ people: [{ userId: 'x' }], optedOut: ['y'] }, 'x') && inMeetingRecord({ people: [], optedOut: ['y'] }, 'y'));
  t('someone only on the session now is not', !inMeetingRecord({ people: [{ userId: 'x' }], optedOut: [] }, 'z'));
  const ctl = src('controllers/meetingController.ts');
  const readable = ctl.slice(ctl.indexOf('async function readable'), ctl.indexOf('export const getMeeting'));
  t('saved transcripts use the meeting reader rule, not session roles', readable.includes('meetingReader(') && !readable.includes('findSessionRole'));
}

function approvals(): void {
  const links = [{ key: 'r:1', name: 'Ann', src: 'S' }];
  t('a new reviewer may decide', linkDecisionVerdict({ links, key: 'r:2', src: 'T', browserKey: null }).ok);
  t('the same reviewer may change their mind', linkDecisionVerdict({ links, key: 'r:1', src: 'S', browserKey: 'r:1' }).ok);
  const again = linkDecisionVerdict({ links, key: 'r:9', src: 'S', browserKey: 'r:1' });
  t('a browser that decided cannot decide again under a new key', !again.ok && again.status === 409 && again.message.includes('Ann'));
  const crowd = Array.from({ length: MAX_PER_SOURCE }, (_, i) => ({ key: `r:${i}`, src: 'S' }));
  const many = linkDecisionVerdict({ links: crowd, key: 'r:new', src: 'S', browserKey: null });
  t('a few anonymous reviewers per network address, then refused', !many.ok && many.status === 429);
  t('another address is unaffected', linkDecisionVerdict({ links: crowd, key: 'r:new', src: 'T', browserKey: null }).ok);
  t('cookie read back for its own round only', browserKeyOf(decidedCookieValue('A', 2, 'r:1'), 'A', 2) === 'r:1' && browserKeyOf(decidedCookieValue('A', 1, 'r:1'), 'A', 2) === null);
  t('addresses are stored hashed', sourceOf('A', '1.2.3.4') !== '1.2.3.4' && sourceOf('A', '1.2.3.4') === sourceOf('A', '1.2.3.4'));
  t('approval route is rate limited', /'\/:token\/approval',[^\n]*linkDecisionLimiter/.test(src('routes/reviewRoutes.ts')));
  t('decisions keep the hashed address', src('services/approvals/flow.ts').includes('src: who.src'));
}

function secrets(): void {
  const base = { JWT_SECRET: 'jwt', WATCH_TOKEN_SECRET: '', PODCAST_STATS_SALT: '' };
  t('no watch secret: JWT_SECRET, nothing to carry over', watchSecretOf(base) === 'jwt' && legacyWatchSecretOf(base) === null);
  const moved = { ...base, WATCH_TOKEN_SECRET: 'w' };
  t('watch secret set: new links use it, old ones still verify', watchSecretOf(moved) === 'w' && legacyWatchSecretOf(moved) === 'jwt');
  t('stats salt falls back only when unset', podcastStatsSaltOf(base) === 'jwt' && podcastStatsSaltOf({ ...base, PODCAST_STATS_SALT: 's' }) === 's');
  const nonce = 'abc';
  const oldHash = hashWatchToken(watchToken('jwt', nonce));
  const alt = altHashFor(nonce, oldHash, 'w');
  t('migration: a registrant made with JWT_SECRET gets the new link hash too', alt === hashWatchToken(watchToken('w', nonce)) && alt !== oldHash);
  t('migration: one made with the new secret needs nothing', altHashFor(nonce, hashWatchToken(watchToken('w', nonce)), 'w') === null);
  t('watch lookup accepts either hash', src('services/webinarWatch.ts').includes('{ tokenHashAlt: h }'));
  t('new registrants use the watch secret', /tokenHash: hashWatchToken\(watchToken\(watchSecret\(\)/.test(src('services/webinarService.ts')));
  const prod = { NODE_ENV: 'production', ...base, PUBLIC_API_URL: '' };
  const w = secretWarnings(prod);
  t('production warns on each fallback', w.some((x) => x.message.startsWith('WATCH_TOKEN_SECRET')) && w.some((x) => x.message.startsWith('PODCAST_STATS_SALT')));
  t('production errors without PUBLIC_API_URL', w.some((x) => x.level === 'error' && x.message.startsWith('PUBLIC_API_URL')));
  t('development says nothing', secretWarnings({ ...prod, NODE_ENV: 'development' }).length === 0);
  let threw = false;
  try { publicBaseOf('', true, { protocol: 'https', host: 'evil.test' }); } catch { threw = true; }
  t('production never builds feed links from the Host header', threw);
  t('development may', publicBaseOf('', false, { protocol: 'http', host: 'localhost:4000' }) === 'http://localhost:4000');
  t('PUBLIC_API_URL wins', publicBaseOf('https://api.test', true, { protocol: 'http', host: 'evil.test' }) === 'https://api.test');
  t('start-up logs the warnings', src('server.ts').includes('secretWarnings(env)'));
}

function ffmpegRules(): void {
  t('local file: file and pipe only', protocolsFor('/tmp/a.mp4') === 'file,pipe');
  t('storage https: adds https/tls/tcp', protocolsFor('https://r2.test/x?sig=1') === 'file,pipe,https,tls,tcp');
  t('plain http in production: refused', protocolsFor('http://169.254.169.254/', true) === 'file,pipe');
  const a = ffArgs('ffmpeg', ['-y', '-i', '/tmp/a.mp4', '-i', 'https://r2.test/b', 'out.mp4'], true);
  t('ffmpeg: a whitelist before every input', a.join(' ') === '-y -protocol_whitelist file,pipe -i /tmp/a.mp4 -protocol_whitelist file,pipe,https,tls,tcp -i https://r2.test/b out.mp4');
  t('ffprobe: one whitelist up front for its input', ffArgs('ffprobe', ['-v', 'error', '/tmp/a.mp4']).slice(0, 2).join(' ') === '-protocol_whitelist file,pipe');
  t('an explicit whitelist is kept', ffArgs('ffmpeg', ['-protocol_whitelist', 'file', '-i', 'x']).length === 4);

  const literal = /\b(spawn|spawnSync|execFile|execFileAsync|execFileSync|run)\(\s*'(ffmpeg|ffprobe)'\s*,(?!\s*ffArgs\()/;
  const bad = walk(SRC).filter((f) => literal.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(SRC, f));
  t(`every ffmpeg/ffprobe run goes through ffArgs${bad.length ? ` (missing: ${bad.join(', ')})` : ''}`, bad.length === 0);
  const fluent = walk(SRC).filter((f) => /from 'fluent-ffmpeg'/.test(fs.readFileSync(f, 'utf8')));
  t('fluent-ffmpeg inputs carry the whitelist', fluent.every((f) => {
    const s = fs.readFileSync(f, 'utf8');
    return (s.match(/\bffmpeg\(\w+\)\s*\n?\s*\.inputOptions\(whitelistOption\(/g) ?? []).length === (s.match(/\bffmpeg\(\w+\)/g) ?? []).length
      && (s.match(/ffmpeg\.ffprobe\(\w+, whitelistOption/g) ?? []).length === (s.match(/ffmpeg\.ffprobe\(/g) ?? []).length;
  }));
}

function realProbe(): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-ffwl-'));
  try {
    // 0.1 s of silent 8 kHz mono PCM, header written by hand.
    const samples = 800;
    const wav = Buffer.alloc(44 + samples * 2);
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + samples * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40);
    const file = path.join(dir, 'a.wav');
    fs.writeFileSync(file, wav);
    let local = '';
    try { local = execFileSync('ffprobe', ffArgs('ffprobe', ['-v', 'error', '-show_entries', 'format=format_name', '-of', 'csv=p=0', file]), { encoding: 'utf8', timeout: 20_000 }); } catch { local = ''; }
    t('real ffprobe with the whitelist still reads a local file', local.trim() === 'wav');
    let refused = false;
    try { execFileSync('ffprobe', ffArgs('ffprobe', ['-v', 'error', '-show_entries', 'format=format_name', '-of', 'csv=p=0', `data:audio/wav;base64,${wav.toString('base64')}`]), { encoding: 'utf8', timeout: 20_000, stdio: 'pipe' }); } catch { refused = true; }
    t('real ffprobe refuses a data: input (not on the whitelist)', refused);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function sizes(): void {
  const touched = [
    'services/streamService.ts', 'services/streamSend.ts', 'controllers/livekitController.ts', 'controllers/meetingController.ts',
    'controllers/approvalController.ts', 'services/approvals/viaLink.ts', 'services/approvals/flow.ts', 'middleware/rateLimit.ts', 'server.ts',
    'config/env.ts', 'services/takeStitchService.ts', 'services/export/ffmpegRun.ts',
  ];
  const over = touched.filter((f) => src(f).split('\n').length > 600);
  t(`touched files stay within 600 lines${over.length ? ` (over: ${over.join(', ')})` : ''}`, over.length === 0);
}

livekit();
uploads();
meetings();
approvals();
secrets();
ffmpegRules();
realProbe();
sizes();
process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
process.exit(failed ? 1 : 0);
