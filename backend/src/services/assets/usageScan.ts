/**
 * Where each stored file is used, worked out by reading the documents that can refer to one (setups and
 * their scenes, scene templates, brand kits, edits, edit templates, clips). A document refers to a file by
 * its address (/api/setups/assets/<file>, uploads/setup-assets/<file> or /uploads/backgrounds/<file>)
 * anywhere in its data, so the scan reads the whole document rather than chasing each field that can hold
 * one: a new kind of layer or overlay is counted the day it ships. Pure; checked by
 * __checks__/asset-rules.check.ts. services/assets/usage.ts loads the documents and caches the result.
 */

export type UsagePlace = 'setup' | 'template' | 'brand' | 'edit' | 'edit-template' | 'clip';

export interface UsageSource { place: UsagePlace; id: string; name: string; doc: unknown }
export interface Usage { place: UsagePlace; id: string; name: string; href: string | null }

const REF = /(\/api\/setups\/assets\/|uploads\/setup-assets\/|\/uploads\/backgrounds\/)([A-Za-z0-9._-]+)/g;

/** The one address the library keys a reference by. */
export function canonicalSrc(prefix: string, file: string): string {
  return prefix === '/uploads/backgrounds/' ? `/uploads/backgrounds/${file}` : `/api/setups/assets/${file}`;
}

/** Every stored-file address inside `doc` (any depth), canonical, without repeats. */
export function refsIn(doc: unknown): string[] {
  let text: string;
  try { text = JSON.stringify(doc) ?? ''; } catch { return []; }
  const out = new Set<string>();
  for (const m of text.matchAll(REF)) out.add(canonicalSrc(m[1], m[2]));
  return [...out];
}

/** Where a place opens in the app; null when it has no page of its own. */
export function hrefOf(place: UsagePlace, id: string): string | null {
  switch (place) {
    case 'setup': return `/dashboard/setups/${id}/scenes`;
    case 'brand': return '/dashboard/setups';
    case 'template': return '/dashboard/setups';
    case 'edit': return `/dashboard/edit/${id}`;
    case 'edit-template': return null;
    case 'clip': return null;
  }
}

/** address -> the places using it, one entry per place. */
export function scanUsage(sources: UsageSource[]): Map<string, Usage[]> {
  const map = new Map<string, Usage[]>();
  for (const s of sources) {
    for (const src of refsIn(s.doc)) {
      const list = map.get(src) ?? [];
      if (!list.some((u) => u.place === s.place && u.id === s.id)) list.push({ place: s.place, id: s.id, name: s.name, href: hrefOf(s.place, s.id) });
      map.set(src, list);
    }
  }
  return map;
}

/** The places using any of an asset's addresses (its own and the copies made from it), without repeats. */
export function usagesOf(srcs: string[], map: Map<string, Usage[]>): Usage[] {
  const out: Usage[] = [];
  for (const src of srcs) for (const u of map.get(src) ?? []) if (!out.some((o) => o.place === u.place && o.id === u.id)) out.push(u);
  return out;
}
