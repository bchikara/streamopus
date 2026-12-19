import { createHash } from 'crypto';

/**
 * A short fingerprint of an edit document: the same for two documents with
 * the same content, whatever order their keys were written in. An export
 * keeps the fingerprint of the document it was made from, so "made from an
 * earlier version" means the document differs, not that something else about
 * the edit (its name) was saved since. Checked by __checks__/doc-hash.check.ts.
 */

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) if (source[key] !== undefined) out[key] = canonical(source[key]);
  return out;
}

export function docHashOf(doc: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonical(doc))).digest('hex').slice(0, 32);
}
