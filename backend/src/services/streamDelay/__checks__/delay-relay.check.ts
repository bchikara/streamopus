// Standalone check for the stream delay relay's state machine (services/streamDelay/relay.ts) with a fake
// ffmpeg, fake files and a fake clock: it waits for the delay to be buffered, starts the send stage that far
// behind, reconnects a dropped platform with backoff alternating main and backup server, gives up loudly,
// takes a Retry, plays out the buffer after Stop, ends on its own when the stream is gone, and aborts.
//
//   run (from backend/):  npx tsx src/services/streamDelay/__checks__/delay-relay.check.ts

import { DelayRelay, SENDING_SETTLE_MS, type RelayChild, type RelayDeps, type RelaySpec } from '../relay';
import { RETRY_DELAYS_MS } from '../../../utils/streamHealth/retry';
import { SOURCE_WAIT_FIRST_MS } from '../../../utils/streamDelay';

let failed = 0;
const last = (a: string[]): string | undefined => a[a.length - 1];
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

interface Proc { args: string[]; stage: 'buffer' | 'send'; exit: (code: number | null) => void; killed: boolean }

function harness(spec: Partial<RelaySpec> = {}) {
  let clock = 0;
  const procs: Proc[] = [];
  const files = new Map<string, string>();
  const removed: string[] = [];
  let refuse: string | null = null;
  const deps: RelayDeps = {
    spawn(args, onExit) {
      const p: Proc = { args, stage: args.includes('-live_start_index') ? 'send' : 'buffer', exit: (c) => { p.killed = true; onExit(c); }, killed: false };
      procs.push(p);
      const child: RelayChild = { kill: () => { if (p.killed) return; p.killed = true; queueMicrotask(() => onExit(p.stage === 'buffer' ? 255 : 0)); } };
      return child;
    },
    readText: async (f) => files.get(f) ?? null,
    removeDir: async (d) => { removed.push(d); },
    makeDir: async () => undefined, closePlaylist: async () => undefined,
    pin: async (url) => (refuse ? { ok: false as const, reason: refuse } : { ok: true as const, target: { url } }),
    now: () => clock,
  };
  const full: RelaySpec = { id: 'r1', pullUrl: 'rtmp://media/delay/d-r1?user=u&pass=p', target: 'rtmp://a.rtmp.youtube.com/live2/K', backupUrl: 'rtmp://b.rtmp.youtube.com/live2?backup=1/K', backupMode: 'failover', delaySec: 10, platform: 'YouTube', ...spec };
  const relay = new DelayRelay(full, '/buf/r1', deps, 0);
  const playlist = (gen: number, segs: number, ended = false) => files.set(`/buf/r1/${gen}/live.m3u8`, ['#EXTM3U', ...Array.from({ length: segs }, (_, i) => `#EXTINF:2.000000,\ns${i}.ts`), ...(ended ? ['#EXT-X-ENDLIST'] : [])].join('\n'));
  const step = async (to: number) => { clock = to; await relay.step(to); await Promise.resolve(); };
  const live = (stage: 'buffer' | 'send') => procs.filter((p) => p.stage === stage && !p.killed);
  return { relay, procs, files, removed, playlist, step, live, at: () => clock, refuse: (r: string | null) => { refuse = r; } };
}

async function buffering(): Promise<void> {
  const h = harness();
  await h.step(0);
  t('starts the buffer stage at once', h.live('buffer').length === 1 && h.relay.status().state === 'waiting');
  t('the buffer stage reads from the media server path', h.procs[0].args.includes('rtmp://media/delay/d-r1?user=u&pass=p'));
  h.playlist(1, 3);
  await h.step(1000);
  t('not sent before the delay is buffered (6 s of 10)', h.live('send').length === 0 && h.relay.status().state === 'buffering');
  h.playlist(1, 5);
  await h.step(2000);
  const send = h.live('send');
  t('sent once the delay is buffered, 5 segments behind', send.length === 1 && send[0].args[send[0].args.indexOf('-live_start_index') + 1] === '-5');
  t('to the main server only', last(send[0].args) === 'rtmp://a.rtmp.youtube.com/live2/K');
  t('not "live" until the platform kept it a few seconds', h.relay.status().state === 'buffering');
  await h.step(2000 + SENDING_SETTLE_MS);
  t('live after a few seconds up', h.relay.status().state === 'live');
}

async function reconnects(): Promise<void> {
  const h = harness();
  await h.step(0);
  h.playlist(1, 6);
  await h.step(1000);
  await h.step(1000 + SENDING_SETTLE_MS);
  h.live('send')[0].exit(1);
  await h.step(7000);
  const st = h.relay.status();
  t('a platform drop: reconnecting with the first wait', st.state === 'reconnecting' && st.retryAt === 6000 + RETRY_DELAYS_MS[0], JSON.stringify(st));
  t('the next try goes to the backup server', st.onBackup);
  await h.step(6000 + RETRY_DELAYS_MS[0] - 1);
  t('nothing before the wait is over', h.live('send').length === 0);
  await h.step(6000 + RETRY_DELAYS_MS[0]);
  const again = h.live('send');
  t('tried again on the backup server, the same delay behind', again.length === 1 && last(again[0].args) === 'rtmp://b.rtmp.youtube.com/live2?backup=1/K' && again[0].args.includes('-5'));
  // Keep failing: six tries, alternating, then given up and said so.
  let now = 6000 + RETRY_DELAYS_MS[0];
  const servers: string[] = [];
  for (let i = 0; i < 12; i++) {
    // The stream keeps arriving at the media server the whole time (the buffer grows).
    h.playlist(1, 7 + i);
    const s = h.live('send')[0];
    if (!s) break;
    servers.push(last(s.args)?.includes('b.rtmp') ? 'B' : 'M');
    s.exit(1);
    await h.step(now + 1);
    const at = h.relay.status().retryAt;
    if (!at) break;
    now = at;
    h.playlist(1, 50 + i);
    await h.step(now);
  }
  t('six tries in all, alternating servers', servers.join('') === 'BMBMBM', servers.join(''));
  const gaveUp = h.relay.status();
  t('then failed, in plain words (never silently)', gaveUp.state === 'failed' && /six tries/.test(gaveUp.text ?? ''));
  h.playlist(1, 30);
  h.relay.retryNow(now + 5);
  await h.step(now + 5);
  t('Retry starts it again at once', h.live('send').length === 1 && h.relay.status().state === 'reconnecting');
}

async function both(): Promise<void> {
  const h = harness({ backupMode: 'both' });
  await h.step(0);
  h.playlist(1, 6);
  await h.step(1000);
  const s = h.live('send')[0];
  t('"both" with a delay: one push to the main server (failover only)', !s.args.includes('tee') && /a\.rtmp/.test(last(s.args) ?? ''));
  s.exit(1);
  await h.step(2000);
  t('"both" with a delay: the next try goes to the backup server', h.relay.status().onBackup);
}

async function stopAndPlayOut(): Promise<void> {
  const h = harness();
  await h.step(0);
  h.playlist(1, 6);
  await h.step(1000);
  await h.step(1000 + SENDING_SETTLE_MS);
  h.relay.stop();
  await Promise.resolve();
  await h.step(8000);
  t('Stop ends the buffer stage and keeps sending', h.live('buffer').length === 0 && h.live('send').length === 1 && !h.relay.finished);
  h.playlist(1, 6, true);
  h.live('send')[0].exit(0);
  await h.step(9000);
  t('done once the last piece is played out', h.relay.finished && h.removed.includes('/buf/r1'));
}

async function sourceGone(): Promise<void> {
  const h = harness();
  await h.step(0);
  h.procs[0].exit(1);
  await h.step(SOURCE_WAIT_FIRST_MS + 10_000);
  t('the stream never came: the relay ends by itself', h.relay.finished && h.live('send').length === 0);
}

async function reconnectSource(): Promise<void> {
  const h = harness();
  await h.step(0);
  h.playlist(1, 6);
  await h.step(1000);
  await h.step(1000 + SENDING_SETTLE_MS);
  // The egress leg to the media server drops: the buffer stage ends and its piece is closed.
  h.live('buffer')[0].exit(1);
  h.playlist(1, 6, true);
  await h.step(9000);
  t('the buffer stage starts again into a new piece', h.live('buffer').length === 1 && h.procs.filter((p) => p.stage === 'buffer').length === 2);
  h.live('send')[0].exit(0);
  h.playlist(2, 5);
  await h.step(10_000);
  const next = h.live('send');
  t('the send stage goes on with the new piece', next.length === 1 && next[0].args.some((a) => a.endsWith('/2/live.m3u8')));
  t('the destination stays live through it', h.relay.status().state === 'live');
}

async function refused(): Promise<void> {
  const h = harness();
  h.refuse('The stream address points inside a private network.');
  await h.step(0);
  h.playlist(1, 6);
  await h.step(1000);
  t('a private platform address is refused before any push', h.live('send').length === 0 && h.relay.status().state === 'failed');
}

async function abort(): Promise<void> {
  const h = harness();
  await h.step(0);
  h.playlist(1, 6);
  await h.step(1000);
  h.relay.abort();
  await Promise.resolve();
  await h.step(2000);
  t('abort ends at once without playing out', h.relay.finished && h.live('send').length === 0 && h.live('buffer').length === 0);
}

void (async () => {
  await buffering();
  await reconnects();
  await both();
  await stopAndPlayOut();
  await sourceGone();
  await reconnectSource();
  await refused();
  await abort();
  process.stdout.write(`\n${failed ? `${failed} FAILED` : 'ALL PASS'}\n`);
  process.exit(failed ? 1 : 0);
})();
