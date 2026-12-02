/**
 * Shared by the public API checks: pass/fail counting, waiting, a throwaway
 * redis-server on a random high port (never the shared Redis: REDIS_HOST and
 * REDIS_PORT are overridden before any app module loads), a throwaway Mongo
 * database name, and a small HTTP client for an Express app on a free port.
 * Not a check itself.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';

let failed = 0;
let passed = 0;

export function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

export function finish(): never {
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

export const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function until(fn: () => Promise<boolean>, ms = 10_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await pause(100); }
  return false;
}

export async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
  });
}

/** Starts redis-server on a free port and points REDIS_HOST/PORT at it. No redis-server: stops the check (never the shared Redis). */
export async function throwawayRedis(): Promise<ChildProcess> {
  if (spawnSync('redis-server', ['--version']).status !== 0) {
    process.stdout.write('FAIL redis-server is not installed; this check never uses the shared Redis\n');
    process.exit(1);
  }
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  const up = await until(async () => new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); }), 5000);
  if (!up) { process.stdout.write('FAIL throwaway redis-server did not start\n'); process.exit(1); }
  return child;
}

/** The configured Mongo server with a database of our own, dropped at the end. */
export function throwawayMongo(tag: string): string {
  const u = new URL(process.env.MONGODB_URI || 'mongodb://localhost:27017/x');
  u.pathname = `/cue-${tag}-check-${process.pid}`;
  process.env.MONGODB_URI = u.toString();
  return u.toString();
}

export interface Answer { status: number; headers: http.IncomingHttpHeaders; body: Record<string, unknown> & { error?: { code?: string; type?: string } } }

/** One request to a local server; JSON in and out. */
export function request(port: number, method: string, path: string, opts: { headers?: Record<string, string>; body?: unknown } = {}): Promise<Answer> {
  const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...opts.headers } }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        let parsed: Answer['body'] = {};
        try { parsed = text ? JSON.parse(text) as Answer['body'] : {}; } catch { parsed = { raw: text }; }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: parsed });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}
