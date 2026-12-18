/**
 * Shared by the public API checks: pass/fail counting, waiting, a throwaway
 * redis-server on a random high port (never the shared Redis: REDIS_HOST and
 * REDIS_PORT are overridden before any app module loads; the database comes
 * from utils/__checks__/checkDb.ts), and a small HTTP client for an Express app on a free port.
 * Not a check itself.
 */
import { spawnSync, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { startOwnRedis } from '../../../utils/__checks__/ownRedis';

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

/** Starts this check's own redis-server (utils/__checks__/ownRedis.ts) and points REDIS_HOST/PORT at it. No redis-server: stops the check (never the shared Redis). */
export async function throwawayRedis(): Promise<ChildProcess> {
  if (spawnSync('redis-server', ['--version']).status !== 0) {
    process.stdout.write('FAIL redis-server is not installed; this check never uses the shared Redis\n');
    process.exit(1);
  }
  const own = await startOwnRedis();
  if (!own) { process.stdout.write('FAIL throwaway redis-server did not start\n'); process.exit(1); }
  return own.child;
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
