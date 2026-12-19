// Standalone check for the live-state push payloads (services/liveView.ts).
//
//   run (from backend/):  npx tsx src/services/__checks__/live-view.check.ts
//
// Asserts: guests get only { live }; the crew gets egress ids, format and target server names; a stream
// address never leaks its path (stream key) or credentials; the canvas comes from the egress layout.

import { egressUnavailable, formatOfLayout, guestLiveView, livePushes, targetHost, type StreamState } from '../liveView';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const streams: StreamState[] = [
  { egressId: 'EG_1', active: true, destinations: 2, failing: 1, format: 'landscape', targets: [{ host: 'a.rtmp.youtube.com', failing: false }, { host: 'live.twitch.tv', failing: true }] },
  { egressId: 'EG_2', active: false, starting: true, destinations: 1, failing: 0, format: 'portrait', targets: [{ host: 'push.tiktok.com', failing: false }] },
];

const { crew, guests } = livePushes('S1', streams);
t('guests get exactly sessionId and live', JSON.stringify(Object.keys(guests).sort()) === JSON.stringify(['live', 'sessionId']));
t('guests see live when one stream is active', guests.live === true);
t('guest payload carries no egress id', !JSON.stringify(guests).includes('EG_'));
t('crew gets both streams', crew.streams.length === 2 && crew.streams[0].egressId === 'EG_1');
t('crew sees the canvas of each stream', crew.streams[1].format === 'portrait');
t('crew sees failing targets', crew.streams[0].targets?.[1].failing === true);
t('nothing active means not live', guestLiveView([{ ...streams[1] }]).live === false);
t('no streams means not live', livePushes('S1', []).guests.live === false);
t('no egress worker reads as unavailable', egressUnavailable(Object.assign(new Error('egress not connected (redis required)'), { status: 500, code: 'internal' })));
t('a 503 from LiveKit reads as unavailable', egressUnavailable(Object.assign(new Error('x'), { status: 503 })));
t('LiveKit not running reads as unavailable', egressUnavailable(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })));
t('a real failure is still a failure', !egressUnavailable(Object.assign(new Error('permission denied'), { status: 401, code: 'unauthenticated' })) && !egressUnavailable(null));

t('target host drops the key path', targetHost('rtmp://a.rtmp.youtube.com/live2/abcd-SECRET') === 'a.rtmp.youtube.com');
t('target host drops credentials and port', targetHost('rtmps://user:pw@live-api-s.facebook.com:443/rtmp/KEY') === 'live-api-s.facebook.com');
t('target host of srt with query', targetHost('srt://ingest.example.org:9000?streamid=KEY') === 'ingest.example.org');
t('target host of garbage is empty', targetHost('not a url') === '');

t('layout stage is landscape', formatOfLayout('stage') === 'landscape');
t('layout portrait', formatOfLayout('portrait') === 'portrait');
t('layout square', formatOfLayout('square') === 'square');
t('no layout is landscape', formatOfLayout(undefined) === 'landscape');

process.exit(failed ? 1 : 0);
