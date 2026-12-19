import mongoose from 'mongoose';
import { ShowPack, ShowPackVersion, type IShowPack, type IShowPackVersion } from '../../models/ShowPack';
import { BUILD_CONTRACT } from '../../utils/packBuild';
import { switchableImport } from '../../utils/packImported';
import { frameBase } from './managePacks';

/**
 * The packs the Show panel of a session may use (docs/THEME_PACKS.md 14): the
 * builder-made and imported packs of the workspace the session's setup lives
 * in, never the viewer's own, so a producer from another account sees the
 * host's packs (presets, palettes and "Switch every scene to"). Only what
 * the panel needs: packs that are on, their latest active version and the
 * versions the setup's scenes use; no scan, no file list, no importer. The
 * switch itself is still built by the server from the stored version
 * (services/packLook.ts through packFinder.ts).
 */

type Id = mongoose.Types.ObjectId;
export interface SessionPackVersion { id: string; seq: number; version: string; key: string; status: string; createdAt: string; manifest: IShowPackVersion['manifest']; frameBase: string }
export interface SessionPack { id: string; slug: string; name: string; status: string; private: true; kind: 'imported' | 'built'; versions: SessionPackVersion[]; latest: string | null }

interface SceneLike { pack?: { id?: unknown; version?: unknown }; layers?: Array<{ type?: unknown; props?: Record<string, unknown> }> }

/** Which pack versions the setup's scenes name: by pack tag (slug + version) and by theme layer key. */
export function usedBy(scenes: unknown): { tags: Set<string>; keys: Set<string> } {
  const tags = new Set<string>();
  const keys = new Set<string>();
  for (const s of (Array.isArray(scenes) ? scenes : []) as SceneLike[]) {
    if (s?.pack && typeof s.pack.id === 'string' && typeof s.pack.version === 'string') tags.add(`${s.pack.id}@${s.pack.version}`);
    for (const l of s?.layers ?? []) if (l?.type === 'theme' && typeof l.props?.key === 'string') keys.add(l.props.key);
  }
  return { tags, keys };
}

/** A pack the Show panel can use: made in the builder, or imported with screens Cue can switch to. */
const usable = (m: IShowPackVersion['manifest']): boolean => m.contract === BUILD_CONTRACT ? Boolean(m.build) : switchableImport(m);

export async function sessionPacks(workspaceId: string | null, scenes: unknown): Promise<SessionPack[]> {
  if (!workspaceId || !mongoose.Types.ObjectId.isValid(workspaceId)) return [];
  const ws = new mongoose.Types.ObjectId(workspaceId);
  const packs = await ShowPack.find({ workspaceId: ws, status: 'active' }).sort({ createdAt: 1 }).lean<Array<IShowPack & { _id: Id }>>();
  if (!packs.length) return [];
  const versions = await ShowPackVersion.find({ workspaceId: ws, packId: { $in: packs.map((p) => p._id) }, status: 'active' }).sort({ seq: -1 }).lean<Array<IShowPackVersion & { _id: Id }>>();
  const used = usedBy(scenes);
  const out: SessionPack[] = [];
  for (const p of packs) {
    const mine = versions.filter((v) => String(v.packId) === String(p._id));
    const latest = mine[0];
    if (!latest || !usable(latest.manifest)) continue;
    const shown = mine.filter((v) => v === latest || used.keys.has(v.key) || used.tags.has(`${p.slug}@${v.version}`));
    out.push({
      id: String(p._id), slug: p.slug, name: p.name, status: p.status, private: true, kind: p.kind ?? 'imported', latest: String(latest._id),
      versions: shown.map((v) => ({ id: String(v._id), seq: v.seq, version: v.version, key: v.key, status: v.status, createdAt: new Date(v.createdAt).toISOString(), manifest: v.manifest, frameBase: frameBase(v.key) })),
    });
  }
  return out;
}
