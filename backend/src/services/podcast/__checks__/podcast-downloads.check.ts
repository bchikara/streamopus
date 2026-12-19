// Check for podcast download counting (../downloads.ts): IAB-style dedupe of one listener
// (salted hash of address + browser) per episode per 24 hours, only the first byte range
// counts, Apple's bytes=0-1 probe and known bots never count, the address is never stored,
// and the zero-filled daily series for the stats chart. Uses an in-memory store.
//
//   run (from backend/):  npx tsx src/services/podcast/__checks__/podcast-downloads.check.ts
//
// Pure: nothing running.

import { countDownload, dailySeries, DEDUPE_MS, firstRange, isBot, visitorHash, type DownloadRequest, type DownloadStore } from '../downloads';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  ok   ${name}\n`); }
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

function memoryStore(): DownloadStore & { rows: Array<{ episodeId: string; visitor: string; at: Date }>; totals: Map<string, number> } {
  const rows: Array<{ episodeId: string; visitor: string; at: Date }> = [];
  const totals = new Map<string, number>();
  return {
    rows, totals,
    async lastAt(episodeId, visitor) {
      const mine = rows.filter((r) => r.episodeId === episodeId && r.visitor === visitor).sort((a, b) => b.at.getTime() - a.at.getTime());
      return mine[0]?.at ?? null;
    },
    async add(episodeId, visitor, at) { rows.push({ episodeId, visitor, at }); totals.set(episodeId, (totals.get(episodeId) ?? 0) + 1); },
  };
}

const APPLE = 'AppleCoreMedia/1.0.0.21E236 (iPhone; U; CPU OS 17_4 like Mac OS X; en_us)';
const SPOTIFY = 'Spotify/8.9.30 Android/34 (Pixel 8)';
const t0 = new Date('2026-11-25T08:00:00Z');
const at = (ms: number) => new Date(t0.getTime() + ms);
const req = (r: Partial<DownloadRequest>): DownloadRequest => ({ episodeId: 'e1', ip: '203.0.113.7', ua: APPLE, range: undefined, now: t0, salt: 'test-salt', ...r });

async function main(): Promise<void> {
  // 1. Pure rules.
  check(isBot(undefined) && isBot('') && isBot('curl/8.4.0') && isBot('Mozilla/5.0 (compatible; Googlebot/2.1)') && isBot('python-requests/2.31') && isBot('facebookexternalhit/1.1'), 'bots and HTTP libraries');
  check(!isBot(APPLE) && !isBot(SPOTIFY) && !isBot('Overcast/3.0 (+http://overcast.fm/; iOS podcast app)') && !isBot('Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Safari/605.1.15'), 'players and browsers are not bots');
  check(firstRange(undefined) && firstRange('bytes=0-') && firstRange('bytes=0-1048575'), 'no range or a range from 0 starts a listen');
  check(!firstRange('bytes=0-1') && !firstRange('bytes=0-0'), 'Apple 1-2 byte probe does not count');
  check(!firstRange('bytes=1048576-') && !firstRange('bytes=-500') && !firstRange('nonsense'), 'later and suffix ranges do not count');
  const h = visitorHash('203.0.113.7', APPLE, 'test-salt');
  check(/^[0-9a-f]{32}$/.test(h) && !h.includes('203') && h !== visitorHash('203.0.113.7', APPLE, 'other-salt') && h !== visitorHash('203.0.113.8', APPLE, 'test-salt'), 'listener id is a salted hash, never the address');

  // 2. Dedupe over a sequence of requests.
  const s = memoryStore();
  const results = [
    await countDownload(s, req({})),                                          // counted
    await countDownload(s, req({ range: 'bytes=0-1', now: at(1000) })),         // probe
    await countDownload(s, req({ range: 'bytes=500000-', now: at(2000) })),     // range
    await countDownload(s, req({ now: at(60_000) })),                         // repeat within 24 h
    await countDownload(s, req({ ua: SPOTIFY, now: at(70_000) })),            // another browser: counted
    await countDownload(s, req({ ip: '198.51.100.2', now: at(80_000) })),     // another address: counted
    await countDownload(s, req({ episodeId: 'e2', now: at(90_000) })),        // another episode: counted
    await countDownload(s, req({ ua: 'curl/8.4.0', now: at(100_000) })),      // bot
    await countDownload(s, req({ now: at(DEDUPE_MS - 1) })),                  // still within 24 h of the first
    await countDownload(s, req({ now: at(DEDUPE_MS + 1) })),                  // a day later: counted again
    await countDownload(s, req({ now: at(DEDUPE_MS + 5000) })),               // repeat of that
  ];
  check(JSON.stringify(results) === JSON.stringify(['counted', 'range', 'range', 'repeat', 'counted', 'counted', 'counted', 'bot', 'repeat', 'counted', 'repeat']), 'decisions in order', results);
  check(s.totals.get('e1') === 4 && s.totals.get('e2') === 1, 'totals per episode', [...s.totals]);
  check(s.rows.every((r) => !r.visitor.includes('203.0.113') && !r.visitor.includes('198.51')), 'stored rows hold no address');

  // 3. Daily series for the chart.
  const days = dailySeries([{ day: '2026-11-25', count: 3 }, { day: '2026-11-23', count: 1 }, { day: '2026-10-01', count: 9 }], 3, new Date('2026-11-25T20:00:00Z'));
  check(JSON.stringify(days) === JSON.stringify([{ day: '2026-11-23', count: 1 }, { day: '2026-11-24', count: 0 }, { day: '2026-11-25', count: 3 }]), 'series zero-filled, oldest first, window only', days);
}

main().then(() => {
  process.stdout.write(`\npodcast-downloads: ${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}, (e: unknown) => {
  process.stdout.write(`podcast-downloads: crashed — ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
