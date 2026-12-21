import fs from 'fs';
import path from 'path';
import { env } from './env';

/**
 * The local certificate a dev run serves HTTPS with (USE_HTTPS=true, the
 * repo's certs/ folder). Shared by server.ts, which picks http or https from
 * it, and the agent's loopback client (services/agent/internalApi.ts), which
 * must call the server with the same scheme.
 */
export function devTlsFiles(): { keyPath: string; certPath: string } | null {
  if (!env.USE_HTTPS) return null;
  const dir = path.join(__dirname, '../../../certs');
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');
  return fs.existsSync(certPath) && fs.existsSync(keyPath) ? { keyPath, certPath } : null;
}
