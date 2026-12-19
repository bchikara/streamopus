// Standalone check for the guest-safe live state (services/liveView.ts guestLiveView).
//
//   run (from backend/):  npx tsx src/services/__checks__/guest-live-view.check.ts
//
// Asserts a guest learns only { live } from the crew's stream list: true when any stream is
// active, false otherwise, and no egress id, count, error, URL or key survives the projection.
// Needs nothing running.

import { guestLiveView, platformOf, type StreamState } from '../liveView';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const secret = 'rtmp://a.rtmp.youtube.com/live2/abcd-efgh-ijkl-mnop';
const active: StreamState = { egressId: 'EG_live123', active: true, destinations: 2, failing: 1, error: `push to ${secret} failed` };
const idle: StreamState = { egressId: 'EG_idle456', active: false, destinations: 1, failing: 0 };
// Fields a future change might add to the crew's view must not reach a guest either.
const leaky = { ...active, url: secret, streamKey: 'abcd-efgh-ijkl-mnop', urls: [secret] } as StreamState;

const live = guestLiveView([idle, active]);
check(live.live === true, 'live when any stream is active', live);
check(guestLiveView([idle]).live === false, 'not live when no stream is active');
check(guestLiveView([]).live === false, 'not live with no streams');

const view = guestLiveView([leaky]);
check(JSON.stringify(Object.keys(view)) === JSON.stringify(['live']), 'only the live key', Object.keys(view));
const text = JSON.stringify(view);
for (const bad of ['EG_', 'rtmp', 'abcd', 'youtube', 'failed', 'destinations', 'failing', 'error']) {
  check(!text.includes(bad), `no "${bad}" in the guest view`, text);
}

// The crew's status line names platforms ("Live on YouTube, Twitch"), never the address.
check(platformOf(secret) === 'YouTube', 'YouTube by its RTMP host', platformOf(secret));
check(platformOf('rtmp://live.twitch.tv/app/key') === 'Twitch', 'Twitch by its RTMP host');
check(platformOf('rtmps://live-api-s.facebook.com:443/rtmp/key') === 'Facebook', 'Facebook by its RTMP host');
check(platformOf('rtmp://stream.example.org/live/key') === 'Custom', 'anything else is Custom');
check(platformOf('not a url') === 'Custom', 'a broken address is Custom');
check(platformOf('rtmp://ebox.com/live') === 'Custom', 'a host ending in x.com is not X');

process.stdout.write(`guest-live-view: ${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
