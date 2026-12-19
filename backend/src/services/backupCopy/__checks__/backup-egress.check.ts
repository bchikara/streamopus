// Standalone check for the backup copy's egress bookkeeping (services/backupCopy/egress.ts),
// with a mocked LiveKit egress client and an in-memory ledger.
//
//   run (from backend/):  npx tsx src/services/backupCopy/__checks__/backup-egress.check.ts
//
// Asserts: a take start records everyone once; a second start for the same person is refused;
// a person who dropped (egress ended) gets a new copy when they come back, a running one is kept;
// stop stops every running egress once and empties the ledger; a second stop does nothing; a
// server without egress is reported calmly and not asked again for a minute; one person who
// could not be recorded does not stop the others.

import { backupKey, ensureBackupFor, startBackupFor, startBackups, stopBackups, type BackupDeps, type BackupEntry, type BackupLedger } from '../egress';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

function memoryLedger(): BackupLedger & { rows: Map<string, BackupEntry[]> } {
  const rows = new Map<string, BackupEntry[]>();
  const list = (s: string) => rows.get(s) ?? [];
  return {
    rows,
    async entries(s) { return list(s).map((e) => ({ ...e })); },
    async claim(s, entry) {
      if (list(s).some((e) => e.userId === entry.userId && e.takeId === entry.takeId && e.state !== 'ended')) return false;
      rows.set(s, [...list(s), { ...entry }]);
      return true;
    },
    async update(s, id, patch) { rows.set(s, list(s).map((e) => (e.id === id ? { ...e, ...patch } : e))); },
    async drop(s, id) { rows.set(s, list(s).filter((e) => e.id !== id)); },
    async takeAll(s) { const out = list(s); rows.delete(s); return out; },
  };
}

function mockClient(opts: { down?: boolean; refuse?: string[] } = {}) {
  const started: string[] = [];
  const stopped: string[] = [];
  const status = new Map<string, number>();
  let n = 0;
  return {
    started, stopped, status,
    client: {
      async startParticipantEgress(_room: string, identity: string) {
        if (opts.down) throw new Error('connect ECONNREFUSED 127.0.0.1:7880');
        if (opts.refuse?.includes(identity)) throw new Error('participant not found');
        const egressId = `EG_${++n}`;
        started.push(identity);
        status.set(egressId, 1);
        return { egressId };
      },
      async stopEgress(id: string) { stopped.push(id); status.set(id, 3); return {}; },
      async listEgress({ egressId }: { egressId: string }) { return status.has(egressId) ? [{ status: status.get(egressId) as number }] : []; },
    },
  };
}

function deps(ledger: BackupLedger, client: ReturnType<typeof mockClient>['client'], clock = { now: 1000 }): BackupDeps {
  return { client: async () => client, ledger, output: async (key) => ({ output: { key }, opts: {} }), now: () => clock.now };
}

async function main(): Promise<void> {
  const ledger = memoryLedger();
  const mock = mockClient();
  const d = deps(ledger, mock.client);

  const out = await startBackups(d, 'S1', 'take1', ['host', 'sam', 'sam']);
  t('take start records each person once', out.length === 2 && out.every((o) => o === 'started') && mock.started.join(',') === 'host,sam');
  const rows = ledger.rows.get('S1') ?? [];
  t('ledger keeps egress, key and start for each', rows.every((r) => r.state === 'running' && r.egressId && r.key?.startsWith('uploads/backup-copy/S1/take1/') && r.startedAt === 1000));
  t('a second start for the same person is refused', (await startBackupFor(d, 'S1', 'take1', 'sam')) === 'already' && mock.started.length === 2);

  t('someone still connected keeps their copy on rejoin', (await ensureBackupFor(d, 'S1', 'take1', 'host')) === 'already');
  const samEgress = rows.find((r) => r.userId === 'sam')?.egressId as string;
  mock.status.set(samEgress, 3);
  t('someone whose copy ended (dropped) gets a new one on return', (await ensureBackupFor(d, 'S1', 'take1', 'sam')) === 'started' && mock.started.length === 3);
  t('the ended copy is kept for the take', (ledger.rows.get('S1') ?? []).filter((r) => r.userId === 'sam').map((r) => r.state).join(',') === 'ended,running');

  const stopped = await stopBackups(d, 'S1');
  t('stop returns every copy, ended ones too', stopped.length === 3);
  t('stop stops only running egress, once each', mock.stopped.length === 2 && !mock.stopped.includes(samEgress));
  t('the ledger is empty after stop', !ledger.rows.has('S1'));
  t('a second stop does nothing', (await stopBackups(d, 'S1')).length === 0 && mock.stopped.length === 2);

  const down = mockClient({ down: true });
  const clock = { now: 5000 };
  const dd = deps(memoryLedger(), down.client, clock);
  t('no egress on this server: reported calmly, no throw', (await startBackupFor(dd, 'S2', 't', 'host')) === 'unavailable');
  t('the claim is released when egress is down', (await dd.ledger.entries('S2')).length === 0);
  t('not asked again within a minute', (await startBackupFor(dd, 'S2', 't', 'sam')) === 'unavailable' && down.started.length === 0);
  clock.now += 61_000;
  t('asked again after a minute', (await startBackupFor(dd, 'S2', 't', 'sam')) === 'unavailable');

  const partial = mockClient({ refuse: ['gone'] });
  const dp = deps(memoryLedger(), partial.client);
  const res = await startBackups(dp, 'S3', 't', ['gone', 'host']);
  t('one person who cannot be recorded does not stop the others', res[0] === 'failed' && res[1] === 'started');

  t('keys are safe paths', backupKey('a/b', 'take 1', 'u', 5) === 'uploads/backup-copy/a_b/take_1/u-5.mp4');

  process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
  process.exit(failed ? 1 : 0);
}

void main();
