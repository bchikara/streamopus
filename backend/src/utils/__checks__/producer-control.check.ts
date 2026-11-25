// Standalone check for the producer's rules (utils/producerControl.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/producer-control.check.ts
//
// Asserts: the host-drop decision (producer present keeps the show going, none ends it, host back wins);
// a producer may end for everyone only past the grace period; who may go live and read the host's setups;
// talkback targets are host, all, or someone present other than yourself.

import { hostDropOutcome, mayReadHostSetups, mayStartStream, normalizeTalkbackTarget, producerMayEndSession } from '../producerControl';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

t('host drop with a producer present: show goes on', hostDropOutcome({ hostConnected: false, producerPresent: true }) === 'producer-covers');
t('host drop with no producer: session ends', hostDropOutcome({ hostConnected: false, producerPresent: false }) === 'end');
t('host back wins even with a producer', hostDropOutcome({ hostConnected: true, producerPresent: true }) === 'host-back');
t('host back with nobody else', hostDropOutcome({ hostConnected: true, producerPresent: false }) === 'host-back');

const grace = 180_000;
t('producer cannot end while the host is here', !producerMayEndSession({ hostAwaySince: null, now: 1_000_000, graceMs: grace }));
t('producer cannot end inside the grace period', !producerMayEndSession({ hostAwaySince: 1_000_000, now: 1_000_000 + grace - 1, graceMs: grace }));
t('producer may end once the host is gone past the grace period', producerMayEndSession({ hostAwaySince: 1_000_000, now: 1_000_000 + grace, graceMs: grace }));

t('host may go live with typed destinations', mayStartStream({ role: 'host', hostPresent: true, usesHostSetup: false }).ok);
t('host may go live with a setup', mayStartStream({ role: 'host', hostPresent: true, usesHostSetup: true }).ok);
t('producer may go live with the host setup while the host is in', mayStartStream({ role: 'producer', hostPresent: true, usesHostSetup: true }).ok);
const absent = mayStartStream({ role: 'producer', hostPresent: false, usesHostSetup: true });
t('producer refused (409) while the host is away', !absent.ok && absent.status === 409);
const typed = mayStartStream({ role: 'producer', hostPresent: true, usesHostSetup: false });
t('producer refused (403) with typed destinations', !typed.ok && typed.status === 403);
const guest = mayStartStream({ role: 'guest', hostPresent: true, usesHostSetup: true });
t('guest refused (403)', !guest.ok && guest.status === 403);
t('outsider refused', !mayStartStream({ role: null, hostPresent: true, usesHostSetup: true }).ok);

t('host reads own setups', mayReadHostSetups({ role: 'host', hostPresent: false }).ok);
t('producer reads host setups while the host is in', mayReadHostSetups({ role: 'producer', hostPresent: true }).ok);
const readAbsent = mayReadHostSetups({ role: 'producer', hostPresent: false });
t('producer refused host setups while the host is away', !readAbsent.ok && readAbsent.status === 409);
t('guest refused host setups', !mayReadHostSetups({ role: 'guest', hostPresent: true }).ok);

const me = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const g = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const present = new Set([me, g]);
t('target host', normalizeTalkbackTarget('host', me, present) === 'host');
t('target everyone', normalizeTalkbackTarget('all', me, present) === 'all');
t('target a present guest', normalizeTalkbackTarget(g, me, present) === g);
t('target yourself refused', normalizeTalkbackTarget(me, me, present) === null);
t('target someone absent refused', normalizeTalkbackTarget('cccccccccccccccccccccccc', me, present) === null);
t('target junk refused', normalizeTalkbackTarget({ $ne: 1 }, me, present) === null);

process.stdout.write(failed ? `${failed} failed\n` : 'ALL PASS\n');
process.exit(failed ? 1 : 0);
