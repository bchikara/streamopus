/**
 * A throwaway redis-server that is provably this check's own. A port found
 * free and then released can be taken by someone else before redis-server
 * binds it (another check's or stack's redis on the same machine): that
 * redis-server then exits at once ("address already in use") and the check
 * talks to the other process's Redis, which vanishes when that process ends,
 * so the check died with ioredis "Connection is closed". Here the server is
 * ours only when the one answering on the port reports our child's pid
 * (INFO server process_id); a lost race picks another port. Not a check itself.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
  });
}

/** The pid the Redis on this port reports, or null when nothing answers. */
function pidOn(port: number): Promise<number | null> {
  return new Promise((resolve) => {
    let text = '';
    const s = net.connect(port, '127.0.0.1', () => s.write('INFO server\r\n'));
    const done = (v: number | null) => { s.destroy(); resolve(v); };
    s.setTimeout(1000, () => done(null));
    s.on('data', (b: Buffer) => {
      text += b.toString('utf8');
      const m = /process_id:(\d+)/.exec(text);
      if (m) done(Number(m[1]));
    });
    s.on('error', () => done(null));
  });
}

async function tryPort(port: number): Promise<ChildProcess | null> {
  const child = spawn('redis-server', ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    if (child.exitCode !== null || child.signalCode !== null) return null;
    const pid = await pidOn(port);
    if (pid === child.pid) return child;
    if (pid !== null) { child.kill(); return null; }
    await pause(50);
  }
  child.kill();
  return null;
}

/** Starts this check's own redis-server and points REDIS_HOST/REDIS_PORT at it; null when none could be started. */
export async function startOwnRedis(): Promise<{ child: ChildProcess; port: number } | null> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const port = await freePort();
    const child = await tryPort(port);
    if (child) {
      process.env.REDIS_HOST = '127.0.0.1';
      process.env.REDIS_PORT = String(port);
      return { child, port };
    }
    process.stdout.write(`note: port ${port} was taken before redis-server bound it; trying another\n`);
  }
  return null;
}
