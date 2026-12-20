import { createHash } from 'crypto';

/**
 * The fingerprint of what a post approval approved (like Export.docHash for
 * exports): the platform, the account it goes to, the video (kind, id,
 * shape), the platform's words and settings, and the AI label. Any change to
 * these after approval makes a different hash, and the post is held for a
 * fresh approval (services/approvals/postGate.ts). The time it goes out is
 * left out on purpose: moving a post is not a change of what is said.
 * Keys are sorted at every level, so the order a field was written in
 * never changes the hash.
 */

export const POST_FIELDS = ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x'] as const;

function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    const s = String((v as { toHexString?: () => string }).toHexString?.() ?? '');
    if (s) return s;
    return Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])]));
  }
  return v instanceof Date ? v.toISOString() : v;
}

export interface HashablePost {
  platform: string;
  accountId: unknown;
  source: { kind: string; id: unknown; aspect?: string };
  aiDisclosure?: unknown;
  media?: string;
  [field: string]: unknown;
}

export function postContentHash(p: HashablePost): string {
  const body = {
    platform: p.platform, accountId: String(p.accountId),
    source: { kind: p.source.kind, id: String(p.source.id), aspect: p.source.aspect ?? null },
    fields: stable(p[p.platform] ?? null), ai: stable(p.aiDisclosure ?? null),
    // The rendered media's identity (services/approvals/postHash.ts mediaIdentity), when the caller read it.
    media: typeof p.media === 'string' ? p.media : null,
  };
  return createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 32);
}
