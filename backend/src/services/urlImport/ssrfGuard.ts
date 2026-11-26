import net from 'node:net';

/**
 * Which addresses an import from a link may reach (services/urlImport/safeFetch.ts).
 * Only public unicast addresses: never loopback, private, carrier-grade NAT,
 * link-local (cloud metadata at 169.254.169.254), multicast, reserved or
 * documentation ranges, in IPv4 or IPv6, including IPv4 hidden inside IPv6
 * (mapped ::ffff:a.b.c.d, NAT64 64:ff9b::/96, 6to4 2002::/16). Pure; checked by
 * __checks__/ssrf-guard.check.ts.
 */

type V4Range = [number, number, number, number, number];

const V4_BLOCKED: Array<[V4Range, string]> = [
  [[0, 0, 0, 0, 8], 'this network'],
  [[10, 0, 0, 0, 8], 'private'],
  [[100, 64, 0, 0, 10], 'carrier-grade NAT'],
  [[127, 0, 0, 0, 8], 'loopback'],
  [[169, 254, 0, 0, 16], 'link-local'],
  [[172, 16, 0, 0, 12], 'private'],
  [[192, 0, 0, 0, 24], 'protocol assignments'],
  [[192, 0, 2, 0, 24], 'documentation'],
  [[192, 88, 99, 0, 24], '6to4 relay'],
  [[192, 168, 0, 0, 16], 'private'],
  [[198, 18, 0, 0, 15], 'benchmarking'],
  [[198, 51, 100, 0, 24], 'documentation'],
  [[203, 0, 113, 0, 24], 'documentation'],
  [[224, 0, 0, 0, 4], 'multicast'],
  [[240, 0, 0, 0, 4], 'reserved'],
];

export function parseIPv4(s: string): number[] | null {
  const parts = s.split('.');
  if (parts.length !== 4) return null;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    out.push(n);
  }
  return out;
}

const toInt = (b: number[]): number => ((b[0] << 24) >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3];

function v4Reason(b: number[]): string | null {
  const ip = toInt(b);
  for (const [[a, b1, c, d, bits], reason] of V4_BLOCKED) {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    if (((ip & mask) >>> 0) === ((toInt([a, b1, c, d]) & mask) >>> 0)) return reason;
  }
  return null;
}

/** 16 bytes, or null. Accepts "::", a dotted IPv4 tail and a zone id (dropped). */
export function parseIPv6(raw: string): number[] | null {
  let s = raw.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  let tail: number[] = [];
  const lastColon = s.lastIndexOf(':');
  if (s.slice(lastColon + 1).includes('.')) {
    const v4 = parseIPv4(s.slice(lastColon + 1));
    if (!v4) return null;
    tail = v4;
    s = `${s.slice(0, lastColon + 1)}0:0`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const groups = (h: string) => (h === '' ? [] : h.split(':'));
  const head = groups(halves[0]);
  const rest = halves.length === 2 ? groups(halves[1]) : [];
  const fill = 8 - head.length - rest.length;
  if ((halves.length === 2 && fill < 1) || (halves.length === 1 && fill !== 0)) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? fill : 0).fill('0'), ...rest];
  const bytes: number[] = [];
  for (const g of all) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    const n = parseInt(g, 16);
    bytes.push(n >> 8, n & 0xff);
  }
  if (tail.length) bytes.splice(12, 4, ...tail);
  return bytes;
}

const startsWith = (b: number[], prefix: number[], bits: number): boolean => {
  for (let i = 0; i < bits; i++) {
    const byte = i >> 3;
    const bit = 7 - (i & 7);
    if (((b[byte] >> bit) & 1) !== ((prefix[byte] >> bit) & 1)) return false;
  }
  return true;
};

const V6_BLOCKED: Array<[number[], number, string]> = [
  [[0x00, 0x64, 0xff, 0x9b, 0, 1], 48, 'NAT64 local'],
  [[0x01, 0, 0, 0, 0, 0, 0, 0], 64, 'discard'],
  [[0x20, 0x01, 0, 0], 32, 'Teredo'],
  [[0x20, 0x01, 0x0d, 0xb8], 32, 'documentation'],
  [[0x20, 0x01, 0x00, 0x10], 28, 'ORCHID'],
  [[0x20, 0x01, 0x00, 0x20], 28, 'ORCHID'],
  [[0x3f, 0xff], 20, 'documentation'],
  [[0xfc], 7, 'private (unique local)'],
  [[0xfe, 0x80], 10, 'link-local'],
  [[0xfe, 0xc0], 10, 'site-local'],
  [[0xff], 8, 'multicast'],
];

function v6Reason(b: number[]): string | null {
  const pad = (p: number[]) => [...p, ...Array<number>(16 - p.length).fill(0)];
  // ::/96 holds "::", "::1" and the old IPv4-compatible form: none is a public address.
  if (startsWith(b, pad([]), 96)) return b.every((x, i) => (i === 15 ? x === 1 : x === 0)) ? 'loopback' : 'unspecified or IPv4-compatible';
  if (startsWith(b, pad([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff]), 96)) return v4Reason(b.slice(12));
  if (startsWith(b, pad([0x00, 0x64, 0xff, 0x9b]), 96)) return v4Reason(b.slice(12));
  if (startsWith(b, pad([0x20, 0x02]), 16)) return v4Reason(b.slice(2, 6));
  for (const [prefix, bits, reason] of V6_BLOCKED) if (startsWith(b, pad(prefix), bits)) return reason;
  // Only global unicast (2000::/3) is public.
  if (!startsWith(b, pad([0x20]), 3)) return 'reserved';
  return null;
}

/** Why an address may not be reached, or null for a public one. Anything that is not an IP literal is refused. */
export function blockedReason(ip: string): string | null {
  const plain = ip.replace(/^\[|\]$/g, '');
  const kind = net.isIP(plain.split('%')[0]);
  if (kind === 4) {
    const b = parseIPv4(plain);
    return b ? v4Reason(b) : 'not an address';
  }
  if (kind === 6) {
    const b = parseIPv6(plain);
    return b ? v6Reason(b) : 'not an address';
  }
  return 'not an address';
}

export const isPublicAddress = (ip: string): boolean => blockedReason(ip) === null;

export interface Resolved { address: string; family: 4 | 6 }
export type LookupAll = (host: string) => Promise<Resolved[]>;

export class BlockedAddress extends Error {
  constructor(readonly host: string, readonly reason: string) { super(`Address not allowed (${reason})`); }
}

/**
 * The one address to connect to for a host. Every address the name resolves to
 * must be public (a name that also points inside is refused as a whole), and
 * the caller connects to the address returned here, never resolving again, so
 * a second DNS answer (rebinding) cannot move the connection inside.
 */
export async function resolvePublic(host: string, lookup: LookupAll, reasonOf: (ip: string) => string | null = blockedReason): Promise<Resolved> {
  const plain = host.replace(/^\[|\]$/g, '');
  const literal = net.isIP(plain.split('%')[0]);
  const found: Resolved[] = literal ? [{ address: plain, family: literal === 6 ? 6 : 4 }] : await lookup(plain);
  if (!found.length) throw new BlockedAddress(host, 'no address');
  for (const r of found) {
    const reason = reasonOf(r.address);
    if (reason) throw new BlockedAddress(host, reason);
  }
  return found.find((r) => r.family === 4) ?? found[0];
}
