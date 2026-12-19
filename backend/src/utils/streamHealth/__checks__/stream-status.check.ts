// Standalone check for stream health: destination states from egress readings, errors in plain words,
// matching reported streams to the addresses we started with, retry backoff, and renderer readings.
//
//   run (from backend/):  npx tsx src/utils/streamHealth/__checks__/stream-status.check.ts

import { classifyError, matchResults, readResult, reasonText, RECONNECT_WINDOW_MS } from '../destStatus';
import { NEW_RETRY, RETRY_DELAYS_MS, autoRetries, exhausted, onFailed, onLive, onManualRetry, onTried, retryDelay, retryDue, type RetryState } from '../retry';
import { parseRendererSample } from '../sample';
import type { ResultReading } from '../types';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

const NOW = 1_000_000;
const res = (p: Partial<ResultReading> = {}): ResultReading => ({ url: 'rtmp://a.rtmp.youtube.com/live2/KEY', status: 0, error: '', startedAt: NOW - 60_000, retries: 0, lastRetryAt: 0, ...p });
const eg = (status: number, error = '') => ({ status, error });

// Errors in plain words
t('bad name is a stream key problem', classifyError('Got error from server: NetStream.Publish.BadName') === 'key');
t('401 is a stream key problem', classifyError('rtmp: server responded 401 Unauthorized') === 'key');
t('rejected connect is the platform refusing', classifyError('NetConnection.Connect.Rejected') === 'refused');
t('timeout is the network', classifyError('dial tcp: i/o timeout') === 'network');
t('could not resolve is the network', classifyError('Could not resolve host live.twitch.tv') === 'network');
t('connection refused is the network', classifyError('connection refused') === 'network');
t('empty error is unknown', classifyError('') === 'unknown' && classifyError('   ') === 'unknown');
t('time limit', classifyError('egress limit reached: max duration') === 'limit');
t('every reason has words, none say "error"', (['key', 'refused', 'network', 'worker', 'limit', 'unknown'] as const).every((r) => reasonText(r).length > 10 && !/error/i.test(reasonText(r))));

// Destination states from egress readings
t('egress starting is connecting', readResult(eg(0), res({ startedAt: 0 }), NOW).state === 'connecting');
t('active without a start time is connecting', readResult(eg(1), res({ startedAt: 0 }), NOW).state === 'connecting');
t('active and started is live', readResult(eg(1), res(), NOW).state === 'live');
t('a retry just now is reconnecting', readResult(eg(1), res({ retries: 1, lastRetryAt: NOW - 2000 }), NOW).state === 'reconnecting');
t('an old retry is live again', readResult(eg(1), res({ retries: 3, lastRetryAt: NOW - RECONNECT_WINDOW_MS - 1 }), NOW).state === 'live');
const f = readResult(eg(1), res({ status: 2, error: 'NetStream.Publish.BadName' }), NOW);
t('failed stream carries its reason', f.state === 'failed' && f.reason === 'key' && f.text === reasonText('key'));
t('failed stream without its own error uses the egress error', readResult(eg(1, 'i/o timeout'), res({ status: 2 }), NOW).reason === 'network');
t('finished stream is ended', readResult(eg(1), res({ status: 1 }), NOW).state === 'ended');
t('egress ending or complete is ended', readResult(eg(2), res(), NOW).state === 'ended' && readResult(eg(3), res(), NOW).state === 'ended');
t('egress failed is failed with its reason', (() => { const r = readResult(eg(4, 'Connect.Rejected'), res(), NOW); return r.state === 'failed' && r.reason === 'refused'; })());
t('egress aborted is failed', readResult(eg(5), res(), NOW).state === 'failed');
t('egress limit reached is failed: limit', readResult(eg(6), res(), NOW).reason === 'limit');
t('a worker that does not answer is failed: worker', readResult(eg(1), res(), NOW, false).reason === 'worker');

// Matching what LiveKit reports to what we started
const urls = ['rtmp://a.rtmp.youtube.com/live2/AAA', 'rtmp://live.twitch.tv/app/BBB', 'rtmp://live.twitch.tv/app/CCC'];
t('exact match', JSON.stringify(matchResults(urls, [urls[2], urls[0], urls[1]])) === '[1,2,0]');
t('keys hidden: matched by address, in order', JSON.stringify(matchResults(urls, ['rtmp://a.rtmp.youtube.com/live2/{a***}', 'rtmp://live.twitch.tv/app/{b***}', 'rtmp://live.twitch.tv/app/{c***}'])) === '[0,1,2]');
t('missing one is -1', JSON.stringify(matchResults(urls, [urls[0]])) === '[0,-1,-1]');
t('an address reported twice after a retry: the newer one counts', JSON.stringify(matchResults([urls[0]], [urls[0], urls[1], urls[0]])) === '[2]');
t('one report is never used twice', JSON.stringify(matchResults(['rtmp://h/app/A', 'rtmp://h/app/B'], ['rtmp://h/app/X'])) === '[0,-1]');

// Retry backoff
t('delays grow then cap at 60 s', JSON.stringify(RETRY_DELAYS_MS) === JSON.stringify([5000, 10000, 20000, 40000, 60000, 60000]));
t('no delay past the last try', retryDelay(6) === null && retryDelay(0) === 5000);
let s: RetryState = onFailed(NEW_RETRY, 'network', NOW);
t('first failure waits 5 s', s.nextAt === NOW + 5000 && !retryDue(s, NOW + 4999) && retryDue(s, NOW + 5000));
t('a second failure report keeps the planned try', onFailed(s, 'network', NOW + 3000).nextAt === NOW + 5000);
s = onTried(s);
s = onFailed(s, 'network', NOW + 6000);
t('second try waits 10 s', s.nextAt === NOW + 16_000 && s.attempts === 1);
let x: RetryState = NEW_RETRY;
for (let i = 0; i < 6; i++) { x = onTried(onFailed(x, 'refused', NOW)); }
x = onFailed(x, 'refused', NOW);
t('gives up after six tries', x.nextAt === null && exhausted(x));
t('a refused stream key is not retried by itself', onFailed(NEW_RETRY, 'key', NOW).nextAt === null && !autoRetries('key') && autoRetries('network'));
let live = onLive({ attempts: 4, nextAt: null, liveSince: null }, NOW);
t('live for under a minute keeps the count', live.attempts === 4);
live = onLive(live, NOW + 60_000);
t('live for a minute resets the count', live.attempts === 0);
t('manual retry starts fresh', JSON.stringify(onManualRetry()) === JSON.stringify(NEW_RETRY));

// Renderer readings
const ok = parseRendererSample({ token: 'x', format: 'portrait', fps: 29.97, kbps: 4100.4, levelDb: -20.6, dropped: 2 }, NOW);
t('reading parsed with the server time', ok?.format === 'portrait' && ok.sample.at === NOW && ok.sample.fps === 30 && ok.sample.kbps === 4100 && ok.sample.levelDb === -21);
t('values clamped', parseRendererSample({ fps: 9999, kbps: -5, levelDb: 20, dropped: 0 }, NOW)?.sample.fps === 240);
t('non-numbers refused', parseRendererSample({ fps: '30', kbps: 1, levelDb: -1, dropped: 0 }, NOW) === null && parseRendererSample(null, NOW) === null && parseRendererSample([], NOW) === null);
t('unknown format is landscape', parseRendererSample({ format: 'wide', fps: 30, kbps: 1, levelDb: -1, dropped: 0 }, NOW)?.format === 'landscape');

process.stdout.write(failed ? `\n${failed} failed\n` : '\nall passed\n');
process.exit(failed ? 1 : 0);
