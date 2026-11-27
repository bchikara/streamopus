/**
 * The client's address the way Express works it out with `trust proxy` set to
 * a hop count (proxy-addr): the connection's address, then X-Forwarded-For read
 * from the right, trusting `trustHops` proxies. Socket.io does not apply
 * Express's setting, so per-address counters on sockets use this instead;
 * without it every client behind the load balancer shares one address.
 */
export function clientAddress(address: string | undefined, forwardedFor: string | string[] | undefined, trustHops: number): string {
  const raw = Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor ?? '';
  const hops = trustHops > 0 ? raw.split(',').map((s) => s.trim()).filter(Boolean).reverse() : [];
  const chain = [address || 'unknown', ...hops];
  return chain[Math.min(Math.max(0, Math.floor(trustHops)), chain.length - 1)];
}
