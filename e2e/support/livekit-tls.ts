import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import type { Page } from '@playwright/test';
import { LIVEKIT_HTTP } from './helpers';

/**
 * Safari blocks ws://localhost:7880 from an https page (Chrome makes an
 * exception for localhost); production uses wss, so this is test-only. A TLS
 * tunnel on 7443 with the dev certificate forwards to the local LiveKit, and
 * a Safari page is pointed at it by rewriting the token response.
 */
export const LIVEKIT_TLS_PORT = 7443;

export function startLiveKitTunnel(): Promise<() => void> {
  const certs = path.resolve(__dirname, '../../certs');
  const server = tls.createServer({ key: fs.readFileSync(path.join(certs, 'key.pem')), cert: fs.readFileSync(path.join(certs, 'cert.pem')) }, (socket) => {
    const upstream = net.connect(Number(new URL(LIVEKIT_HTTP).port || 7880), '127.0.0.1');
    socket.pipe(upstream).pipe(socket);
    const end = () => { socket.destroy(); upstream.destroy(); };
    socket.on('error', end); upstream.on('error', end);
  });
  return new Promise((resolve, reject) => {
    // A tunnel already on the port (another run) does the same job: reuse it.
    server.once('error', (e: NodeJS.ErrnoException) => (e.code === 'EADDRINUSE' ? resolve(() => undefined) : reject(e)));
    server.listen(LIVEKIT_TLS_PORT, () => resolve(() => server.close()));
  });
}

/** Points this page's LiveKit connection at the TLS tunnel. */
export async function useLiveKitTunnel(page: Page): Promise<void> {
  await page.route('**/api/livekit/token', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { wsUrl?: string };
    if (body.wsUrl) body.wsUrl = `wss://localhost:${LIVEKIT_TLS_PORT}`;
    await route.fulfill({ response: res, json: body });
  });
}
