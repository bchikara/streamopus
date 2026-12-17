// Standalone check for stream delay, backup ingest and the reconnect line (tracker stream-abr-delay-failover):
// the delay rules (limits, playlist reading, where the send stage starts, ffmpeg arguments), YouTube's backup
// server, failover alternation, the relay's state on a destination, and "Reconnected to YouTube after 4 s".
//
//   run (from backend/):  npx tsx src/utils/streamHealth/__checks__/stream-delivery.check.ts

import { bufferArgs, clampDelay, delayLabel, listSizeFor, MAX_DELAY_SEC, parsePlaylist, sendArgs, startIndex, bufferRetryMs } from '../../streamDelay';
import { backupLine, backupModeOf, isYoutubeBackup, nextAddress, NOTICE_MS, reconnectedText, youtubeBackupOf } from '../backup';
import { relayView, retryAddress, stepRecovery, type Recovery } from '../recovery';
import { RETRY_DELAYS_MS, exhausted, onFailed, onTried, retryDue, NEW_RETRY, type RetryState } from '../retry';

let failed = 0;
const last = (a: string[]): string | undefined => a[a.length - 1];
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

// Delay limits
t('no delay by default', clampDelay(undefined) === 0 && clampDelay(null) === 0 && clampDelay('') === 0);
t('negative and nonsense are no delay', clampDelay(-5) === 0 && clampDelay('abc') === 0 && clampDelay(NaN) === 0);
t('120 s is the most', clampDelay(500) === MAX_DELAY_SEC && clampDelay(120) === 120);
t('whole seconds', clampDelay(29.6) === 30 && clampDelay('45') === 45);
t('label in seconds', delayLabel(30) === 'Delayed by 30 s' && delayLabel(5) === 'Delayed by 5 s');
t('label in minutes when whole', delayLabel(60) === 'Delayed by 1 min' && delayLabel(120) === 'Delayed by 2 min' && delayLabel(90) === 'Delayed by 90 s');
t('no label without delay', delayLabel(0) === '');
t('buffer keeps the delay plus a margin', listSizeFor(30) === 25 && listSizeFor(120) === 70);
t('buffer stage retry waits grow to 5 s', bufferRetryMs(0) === 1000 && bufferRetryMs(1) === 2000 && bufferRetryMs(5) === 5000);

// Playlist and the send stage's start
const pl = (durs: number[], ended = false): string => ['#EXTM3U', '#EXT-X-TARGETDURATION:4', ...durs.flatMap((d, i) => [`#EXTINF:${d.toFixed(6)},`, `s${i}.ts`]), ...(ended ? ['#EXT-X-ENDLIST'] : [])].join('\n');
const p10 = parsePlaylist(pl([3.88, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]));
t('reads segment durations', p10.durations.length === 11 && p10.durations[0] === 3.88 && !p10.ended);
t('reads the end of a playlist', parsePlaylist(pl([2, 2], true)).ended);
t('first start waits until the delay is buffered', startIndex(parsePlaylist(pl([2, 2, 2])), 30, true) === null);
t('first start: fewest last segments holding the delay', startIndex(p10, 20, true) === -10);
t('a 7 s delay starts 3 segments back (6 s, the segment being written adds about 1 s)', startIndex(p10, 7, true) === -3);
t('a later start takes what is there', startIndex(parsePlaylist(pl([2, 2, 2])), 30, false) === 0);
t('nothing written yet: wait', startIndex(parsePlaylist('#EXTM3U'), 10, false) === null);
t('an ended empty piece is skipped through', startIndex(parsePlaylist('#EXTM3U\n#EXT-X-ENDLIST'), 10, false) === 0);
t('an ended short piece starts at once even on the first start', startIndex(parsePlaylist(pl([2, 2], true)), 30, true) === 0);

// ffmpeg arguments
const b = bufferArgs('rtmp://media/delay/d-x?user=u&pass=p', '/tmp/r/1/live.m3u8', '/tmp/r/1/s%06d.ts', 30);
t('buffer stage copies, never re-encodes', b.includes('copy') && !b.includes('libx264'));
t('buffer stage keeps the right number of segments and deletes older ones', b[b.indexOf('-hls_list_size') + 1] === '25' && b[b.indexOf('-hls_flags') + 1] === 'delete_segments');
t('buffer stage never reads stdin', b.includes('-nostdin'));
const one = sendArgs('/tmp/r/1/live.m3u8', -15, { url: 'rtmps://a.rtmps.youtube.com/live2/KEY' });
t('send stage: real-time pace, the delay behind, flv out', one.includes('-re') && one[one.indexOf('-live_start_index') + 1] === '-15' && one[one.length - 2] === 'flv' && one[one.length - 1] === 'rtmps://a.rtmps.youtube.com/live2/KEY');
const pinnedOne = sendArgs('x', 0, { url: 'rtmp://142.250.1.1/live2/KEY', tcUrl: 'rtmp://a.rtmp.youtube.com/live2', app: 'live2', playpath: 'KEY' });
t('a pinned target: the address in the URL, the names as RTMP options', last(pinnedOne) === 'rtmp://142.250.1.1/live2/KEY' && pinnedOne[pinnedOne.indexOf('-rtmp_tcurl') + 1] === 'rtmp://a.rtmp.youtube.com/live2' && pinnedOne[pinnedOne.indexOf('-rtmp_app') + 1] === 'live2' && pinnedOne[pinnedOne.indexOf('-rtmp_playpath') + 1] === 'KEY');
t('one push only (no tee)', !pinnedOne.includes('tee'));

// YouTube's backup server
t('backup of the main rtmp server', youtubeBackupOf('rtmp://a.rtmp.youtube.com/live2/abcd-1234') === 'rtmp://b.rtmp.youtube.com/live2?backup=1/abcd-1234');
t('backup of the main rtmps server keeps the port', youtubeBackupOf('rtmps://a.rtmps.youtube.com:443/live2/k') === 'rtmps://b.rtmps.youtube.com:443/live2?backup=1/k');
t('the server YouTube named wins', youtubeBackupOf('rtmp://a.rtmp.youtube.com/live2/k', 'rtmp://b.rtmp.youtube.com/live2?backup=1') === 'rtmp://b.rtmp.youtube.com/live2?backup=1/k');
t('a strange named server is not trusted', youtubeBackupOf('rtmp://a.rtmp.youtube.com/live2/k', 'rtmp://evil.example/live2?backup=1') === 'rtmp://b.rtmp.youtube.com/live2?backup=1/k');
t('no backup for other platforms', youtubeBackupOf('rtmp://live.twitch.tv/app/k') === null && youtubeBackupOf('rtmps://live-api-s.facebook.com:443/rtmp/k') === null);
t('no backup for an address without a key', youtubeBackupOf('rtmp://a.rtmp.youtube.com/live2') === null);
t('recognises a backup address', isYoutubeBackup('rtmp://b.rtmp.youtube.com/live2?backup=1/k') && !isYoutubeBackup('rtmp://a.rtmp.youtube.com/live2/k'));
t('mode defaults to failover', backupModeOf(undefined) === 'failover' && backupModeOf('x') === 'failover' && backupModeOf('both') === 'both' && backupModeOf('off') === 'off');
t('failover alternates main and backup', nextAddress('main', 'failover', true) === 'backup' && nextAddress('backup', 'failover', true) === 'main');
t('no failover without a backup, or when sending to both, or off', nextAddress('main', 'failover', false) === 'main' && nextAddress('main', 'both', true) === 'main' && nextAddress('main', 'off', true) === 'main');
const M = 'rtmp://a.rtmp.youtube.com/live2/k';
const B = 'rtmp://b.rtmp.youtube.com/live2?backup=1/k';
t('retry address: main failed, try the backup', retryAddress(M, M, B, 'failover').url === B && retryAddress(M, M, B, 'failover').onBackup);
t('retry address: backup failed, back to main', retryAddress(B, M, B, 'failover').url === M && !retryAddress(B, M, B, 'failover').onBackup);
t('retry address: same address without failover', retryAddress(M, M, B, 'off').url === M && retryAddress(M, M, null, 'failover').url === M);

// Backoff with failover: six tries, alternating, then given up (never silently: the panel says so)
let r: RetryState = { ...NEW_RETRY };
let at = 0;
let cur = M;
const seen: string[] = [];
for (let i = 0; i < 10; i++) {
  r = onFailed(r, 'network', at);
  if (r.nextAt === null) break;
  at = r.nextAt;
  if (retryDue(r, at)) { r = onTried(r); cur = retryAddress(cur, M, B, 'failover').url; seen.push(cur === B ? 'B' : 'M'); }
}
t('six automatic tries, alternating servers', seen.join('') === 'BMBMBM', seen.join(''));
t('waits 5, 10, 20, 40, 60, 60 s', at === RETRY_DELAYS_MS.reduce((s, x) => s + x, 0), String(at));
t('then given up', exhausted(r));
t('a refused key never fails over or retries by itself', onFailed({ ...NEW_RETRY }, 'key', 0).nextAt === null);

// Reconnect line
t('reconnected after 4 s', reconnectedText('YouTube', 4000) === 'Reconnected to YouTube after 4 s.');
t('under a second reads 1 s', reconnectedText('Twitch', 300) === 'Reconnected to Twitch after 1 s.');
t('over a minute', reconnectedText('YouTube', 125_000) === 'Reconnected to YouTube after 2 min 5 s.' && reconnectedText('YouTube', 120_000) === 'Reconnected to YouTube after 2 min.');
const live: Recovery = { downSince: null, lastLiveAt: 10_000 };
const down = stepRecovery(live, 'live', 'reconnecting', 'YouTube', 12_000);
t('leaving live starts the outage when it was last seen live', down.downSince === 10_000);
const back = stepRecovery(down, 'reconnecting', 'live', 'YouTube', 14_000);
t('coming back: "Reconnected to YouTube after 4 s" for a minute', back.notice?.text === 'Reconnected to YouTube after 4 s.' && back.notice.until === 14_000 + NOTICE_MS && back.downSince === null);
const viaLiveKit = stepRecovery(down, 'reconnecting', 'live', 'YouTube', 30_000, 13_000);
t("LiveKit's own reconnect time is used when known", viaLiveKit.notice?.text === 'Reconnected to YouTube after 3 s.');
const failedBack = stepRecovery(stepRecovery(live, 'live', 'failed', 'Twitch', 11_000), 'connecting', 'live', 'Twitch', 31_000);
t('back after a retry (via connecting) also says so', failedBack.notice?.text === 'Reconnected to Twitch after 21 s.');
t('first time live says nothing', stepRecovery({ downSince: null, lastLiveAt: null }, 'connecting', 'live', 'YouTube', 5).notice === undefined);
t('staying live keeps the line until it runs out', stepRecovery(back, 'live', 'live', 'YouTube', 20_000).notice?.text === back.notice?.text);

// A delayed destination's row
const ok = { state: 'live' as const };
t('relay buffering: connecting, says when it starts', relayView(ok, { state: 'buffering', onBackup: false }, 30, 0).state === 'connecting' && /in 30 s/.test(relayView(ok, { state: 'buffering', onBackup: false }, 30, 0).text ?? ''));
t('relay sending: live', relayView(ok, { state: 'live', onBackup: false }, 30, 0).state === 'live');
t('relay reconnecting: says when it tries again', relayView(ok, { state: 'reconnecting', onBackup: false, retryAt: 10_000 }, 30, 0).text === 'The platform dropped the connection. Trying again in 10 s.');
t('relay failed: failed with its words', relayView(ok, { state: 'failed', onBackup: false, text: 'Gave up.' }, 30, 0).state === 'failed');
t('no instance runs the relay: reconnecting, never live', relayView(ok, null, 30, 0).state === 'reconnecting');
t('the egress leg failing wins', relayView({ state: 'failed', reason: 'network' }, { state: 'live', onBackup: false }, 30, 0).state === 'failed');
t('stopped but playing out: live, says so', relayView({ state: 'ended' }, { state: 'live', onBackup: false }, 30, 0, true).text === 'Stopped. Playing out the last 30 s.');
t('stopped and done: ended', relayView({ state: 'ended' }, { state: 'done', onBackup: false }, 30, 0, true).state === 'ended');

// Backup lines
t('failover on the main server says nothing', backupLine('failover', true, false, false) === null);
t('on the backup server says so', /backup server/.test(backupLine('failover', true, true, false) ?? ''));
t('both: says it also sends to the backup', backupLine('both', true, false, false) === 'Also sending to the backup server.');
t('no backup: nothing', backupLine('both', false, false, false) === null && backupLine('off', true, true, false) === null);

process.stdout.write(`\n${failed ? `${failed} FAILED` : 'ALL PASS'}\n`);
process.exit(failed ? 1 : 0);
