import mongoose from 'mongoose';
import Brand from '../../models/Brand';
import { Clip } from '../../models/Clip';
import { EditTemplate } from '../../models/EditTemplate';
import { Edit, Project } from '../../models/Project';
import Setup from '../../models/Setup';
import Template from '../../models/Template';
import { ownerKey, ownerScope, type AssetOwner } from './owner';
import { scanUsage, type Usage, type UsagePlace, type UsageSource } from './usageScan';

/**
 * Loads the owner's documents that can use a stored file and scans them (usageScan.ts). The result is kept
 * per owner for fifteen seconds and dropped whenever the library itself changes, so the Assets view and the delete
 * guard read the same answer without re-reading every edit on each request.
 */

const TTL_MS = 15_000;
const MAX_DOCS = 2000;
const cache = new Map<string, { at: number; map: Map<string, Usage[]> }>();

type Lean = { _id: mongoose.Types.ObjectId; name?: string; title?: string } & Record<string, unknown>;

const rows = (place: UsagePlace, docs: Lean[]): UsageSource[] =>
  docs.map((d) => ({ place, id: String(d._id), name: d.name || d.title || 'Untitled', doc: d }));

async function loadSources(owner: AssetOwner): Promise<UsageSource[]> {
  const scope = ownerScope(owner);
  // Edits by the owner's shows rather than Edit.userId, which edits made before it was kept do not have.
  const shows = await Project.find(scope).distinct('_id');
  const [setups, templates, brands, edits, editTemplates, clips] = await Promise.all([
    Setup.find(scope).select('name scenes').limit(MAX_DOCS).lean<Lean[]>(),
    Template.find(scope).limit(MAX_DOCS).lean<Lean[]>(),
    Brand.find(scope).select('name logo').limit(MAX_DOCS).lean<Lean[]>(),
    Edit.find({ projectId: { $in: shows } }).select('name timeline').limit(MAX_DOCS).lean<Lean[]>(),
    EditTemplate.find(scope).select('name look').limit(MAX_DOCS).lean<Lean[]>(),
    Clip.find(scope).select('title audiogram').limit(MAX_DOCS).lean<Lean[]>(),
  ]);
  return [
    ...rows('setup', setups), ...rows('template', templates), ...rows('brand', brands),
    ...rows('edit', edits), ...rows('edit-template', editTemplates), ...rows('clip', clips),
  ];
}

/** address -> places using it, for the owner (cached). */
export async function usageMap(owner: AssetOwner): Promise<Map<string, Usage[]>> {
  const key = ownerKey(owner);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.map;
  const map = scanUsage(await loadSources(owner));
  cache.set(key, { at: Date.now(), map });
  return map;
}

/** Forget the owner's cached usage (after an upload, a delete, or a file used somewhere new). */
export function forgetUsage(owner: AssetOwner): void {
  cache.delete(ownerKey(owner));
}
