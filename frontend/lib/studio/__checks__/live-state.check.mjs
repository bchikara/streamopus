// Run: node --experimental-strip-types lib/studio/__checks__/live-state.check.mjs
// The Go live panel's view of a running stream, derived from the server (lib/studio/liveState.ts).
import { endedStreams, liveFromServer, parseLiveBody, platformOfHost, runningStreams } from '../liveState.ts';
let fail = 0;
const t = (name, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) { fail++; console.log('FAIL', name, 'got', g, 'want', w); } else console.log('ok  ', name); };

const presets = {
  youtube: 'rtmp://a.rtmp.youtube.com/live2', twitch: 'rtmp://live.twitch.tv/app', facebook: 'rtmps://live-api-s.facebook.com:443/rtmp',
  instagram: 'rtmps://live-upload.instagram.com:443/rtmp', tiktok: 'rtmp://push.tiktokv.com/stream', custom: '',
};

t('guest body is guest view', parseLiveBody({ live: true }), { guestView: true, live: true, streams: [] });
t('crew body with nothing going out', parseLiveBody({ streams: [] }), { guestView: false, live: false, streams: [] });
t('junk body is not live', parseLiveBody(null).live, false);
const body = parseLiveBody({ streams: [
  { egressId: 'EG_L', active: true, destinations: 2, failing: 1, format: 'landscape', targets: [{ host: 'b.rtmp.youtube.com', failing: false }, { host: 'live.twitch.tv', failing: true }] },
  { egressId: 'EG_P', active: false, starting: true, destinations: 1, failing: 0, format: 'portrait', targets: [{ host: 'push.tiktokv.com', failing: false }] },
  { egressId: 'EG_X', active: false, destinations: 1, failing: 0 },
  { nope: 1 },
] });
t('crew body keeps valid streams only', body.streams.map((s) => s.egressId), ['EG_L', 'EG_P', 'EG_X']);
t('crew body is live when one is active', body.live, true);
t('running = active or starting', runningStreams(body.streams).map((s) => s.egressId), ['EG_L', 'EG_P']);

const live = liveFromServer(body.streams, presets);
t('after a refresh the panel is streaming', live.streaming, true);
t('egress ids per canvas (Stop can end them)', live.egressIds, { landscape: 'EG_L', portrait: 'EG_P' });
t('rows name the platform from the server name', live.rows.map((r) => r.platform), ['youtube', 'twitch', 'tiktok']);
t('rows carry live / error / connecting', live.rows.map((r) => r.status), ['live', 'error', 'connecting']);
t('nothing running: setup form', liveFromServer([], presets), { streaming: false, egressIds: {}, rows: [] });
t('a stream without format is 16:9', liveFromServer([{ egressId: 'E', active: true, destinations: 0, failing: 0 }], presets).egressIds, { landscape: 'E' });

t('unknown host is custom', platformOfHost('ingest.example.org', presets), 'custom');
t('facebook host', platformOfHost('live-api-s.facebook.com', presets), 'facebook');
t('instagram host', platformOfHost('live-upload.instagram.com', presets), 'instagram');

t('a stream seen then gone has ended', endedStreams(['A', 'B'], new Set(['A', 'B']), ['B']), ['A']);
t('a stream not listed yet has not ended', endedStreams(['A'], new Set(), []), []);
t('all still running', endedStreams(['A'], new Set(['A']), ['A']), []);
process.exit(fail ? 1 : 0);
