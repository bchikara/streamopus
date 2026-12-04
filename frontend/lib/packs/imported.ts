import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { DEFAULT_BRAND, type Brand } from '@/lib/stage/brand';
import type { Layer, Scene } from '@/lib/stage/scene';
import { storedZip } from './zip';

/**
 * Imported show packs (docs/THEME_PACKS.md 3.3, 7.5): private to the
 * workspace, listed in the gallery's "Yours" row. Shapes mirror backend
 * services/packs/managePacks.ts. Applying one makes a brand kit and ordinary
 * setup scenes whose pack screens are `theme` layers (drawn in the sandboxed
 * pack frame, components/stage/PackFrame.tsx); everything else stays editable.
 */

export const IMPORT_SLOTS = ['startingSoon', 'live', 'liveNoCam', 'brb', 'ending', 'offline'] as const;
export type ImportSlot = (typeof IMPORT_SLOTS)[number];
export const IMPORT_SLOT_LABEL: Record<ImportSlot, string> = { startingSoon: 'Starting soon', live: 'Live', liveNoCam: 'Live, no camera', brb: 'Be right back', ending: 'Ending', offline: 'Offline' };

export interface ScanWarning { file: string; line: number; what: 'network' | 'escape' | 'storage' | 'eval' | 'external-url' | 'popup'; text: string }
export interface PackScan { warnings: ScanWarning[]; dropped: string[]; counts: Record<'image' | 'video' | 'font' | 'audio' | 'code', number>; bytes: number; files: number; webgl: boolean }
interface Rect { x: number; y: number; width: number; height: number }
export interface ImportedManifest {
  id: string; name: string; version: string; legal: string; contract: string; accent: string; tokens: Record<string, string>; palettes: string[];
  copy: Record<string, string>; webcam: Rect | null; moments: string[]; lowerThirds: Array<{ title: string; subtitle: string }>; ticker: string[];
  slots: Partial<Record<ImportSlot, { entry: string; overlay: boolean }>>;
  stinger: { file: string; cutAt: number; ms: number } | null; fallback: { still?: string; loop?: string };
}
export interface PackVersion { id: string; seq: number; version: string; key: string; status: 'pending' | 'active' | 'disabled'; createdAt: string; manifest: ImportedManifest; scan: PackScan; frameBase: string }
export interface ImportedPack { id: string; slug: string; name: string; status: 'active' | 'disabled'; private: true; versions: PackVersion[]; latest: string | null }
export interface PendingImport extends PackVersion { packId: string; packName: string; newVersionOf: string | null }

/** What the scan's findings mean, in the uploader's words. */
export const SCAN_LINE: Record<ScanWarning['what'], string> = {
  network: 'tries to reach the internet; Cue blocks that',
  'external-url': 'points at an address on the internet; Cue blocks loading it',
  escape: 'tries to reach the page around it; Cue blocks that',
  popup: 'tries to open a window; Cue blocks that',
  storage: 'tries to keep data in the browser; Cue gives it none',
  eval: 'builds code from text, which Cue blocks',
};

export const latestOf = (p: ImportedPack): PackVersion | undefined => p.versions.find((v) => v.id === p.latest) ?? p.versions.find((v) => v.status === 'active');

export async function listImported(): Promise<{ packs: ImportedPack[]; off: boolean }> {
  const r = await api.get<{ packs: ImportedPack[] }>('/api/packs');
  const body = r as unknown as { packs?: ImportedPack[]; code?: string };
  return { packs: r.success && Array.isArray(body.packs) ? body.packs : [], off: body.code === 'not-set-up' };
}

export type ImportReply = { ok: true; pending: PendingImport } | { ok: false; message: string; problems: string[] };

/** Sends a .cuepack (or a folder zipped here) for the scan; nothing is added until confirmImport. */
export async function sendImport(file: Blob, name: string): Promise<ImportReply> {
  const form = new FormData();
  form.append('file', file, name);
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
  try {
    const res = await fetch(`${API_BASE_URL}/api/packs/import`, { method: 'POST', body: form, credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} });
    const body = (await res.json().catch(() => ({}))) as { import?: PendingImport; message?: string; problems?: string[] };
    if (res.status === 201 && body.import) return { ok: true, pending: body.import };
    return { ok: false, message: body.message || 'Could not read that pack.', problems: Array.isArray(body.problems) ? body.problems.slice(0, 8) : [] };
  } catch (e) {
    logger.warn('packs: import failed', e);
    return { ok: false, message: 'Could not reach Cue. Check the connection and try again.', problems: [] };
  }
}

export async function confirmImport(versionId: string): Promise<ImportedPack[] | null> {
  const r = await api.post<{ packs: ImportedPack[] }>(`/api/packs/imports/${versionId}/confirm`);
  const body = r as unknown as { packs?: ImportedPack[] };
  return r.success && body.packs ? body.packs : null;
}

export const cancelImport = (versionId: string) => api.delete(`/api/packs/imports/${versionId}`);

/** A chosen folder (webkitdirectory) as one zip, paths relative to the folder. Hidden files are left out. */
export async function zipFolder(files: File[]): Promise<Blob> {
  const entries: Array<{ path: string; data: Uint8Array }> = [];
  for (const f of files) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    if (rel.split('/').some((p) => p.startsWith('.'))) continue;
    entries.push({ path: rel, data: new Uint8Array(await f.arrayBuffer()) });
  }
  return new Blob([storedZip(entries) as BlobPart], { type: 'application/zip' });
}

const BASE: Omit<Layer, 'id' | 'type' | 'name' | 'props'> = { x: 0, y: 0, w: 100, h: 100, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false };

function themeLayer(v: PackVersion, slot: ImportSlot, palette: string): Layer {
  const m = v.manifest;
  const overlay = Boolean(m.slots[slot]?.overlay);
  return {
    ...BASE, id: `pack-${slot}`, type: 'theme', name: `${m.name}: ${IMPORT_SLOT_LABEL[slot]}`, locked: true,
    props: { key: v.key, slot, overlay, palette, still: overlay ? '' : (m.fallback?.still ?? ''), loop: overlay ? '' : (m.fallback?.loop ?? ''), background: m.tokens?.ink ?? '#0A0A0A' },
  };
}

/** The live scenes: the game, the host camera in the pack's webcam slot, the pack's overlay on top. */
function liveLayers(v: PackVersion, slot: ImportSlot, palette: string): Layer[] {
  const cam = v.manifest.webcam;
  const out: Layer[] = [{ ...BASE, id: 'game', type: 'display', name: 'Game or screen', props: { fit: 'contain', audio: true } }];
  if (slot === 'live' && cam) {
    out.push({ ...BASE, id: 'host-cam', type: 'person', name: 'Host camera', x: (cam.x / 1920) * 100, y: (cam.y / 1080) * 100, w: (cam.width / 1920) * 100, h: (cam.height / 1080) * 100, props: { bind: 'host', nameTag: false, mirror: false } });
  }
  out.push(themeLayer(v, slot, palette));
  return out;
}

/** One scene per slot the pack has, in run order, with the pack's stinger between them. */
export function importedScenes(v: PackVersion, palette = v.manifest.palettes[0] ?? ''): Scene[] {
  const m = v.manifest;
  const transition: Scene['transition'] = m.stinger ? { type: 'stinger', ms: m.stinger.ms, src: `@pack/${v.key}/${m.stinger.file}`, cutAt: m.stinger.cutAt } : { type: 'fade', ms: 300, src: '', cutAt: 500 };
  return IMPORT_SLOTS.filter((s) => m.slots[s]).map((slot, i) => ({
    id: `pack-${slot}`, name: IMPORT_SLOT_LABEL[slot], hotkey: String(i + 1), transition,
    layers: m.slots[slot]?.overlay ? liveLayers(v, slot, palette) : [themeLayer(v, slot, palette)],
  }));
}

/** A brand kit from the pack's accent and named tokens (dark ink for the background, paper for text, when the pack names them). */
export function importedBrand(v: PackVersion): Omit<Brand, 'id'> {
  const t = v.manifest.tokens ?? {};
  const pick = (...names: string[]) => names.map((n) => t[n]).find(Boolean);
  return {
    ...DEFAULT_BRAND, name: v.manifest.name,
    colors: { ...DEFAULT_BRAND.colors, accent: v.manifest.accent, background: pick('ink', 'bg', 'background', 'night') ?? DEFAULT_BRAND.colors.background, text: pick('paper', 'text', 'fg', 'white') ?? DEFAULT_BRAND.colors.text },
  };
}
