import type { PackManifest } from './packManifest';
import { writeStoredZip } from './packZip';

/**
 * `.cuepack` export of an imported show pack (docs/THEME_PACKS.md 10.4): the
 * version's own files plus a `pack.json` written from its stored manifest, so
 * importing it again gives the same pack. Only what the manifest and the
 * version's file list hold goes in: never the version key (the pack origin
 * address), ids of the workspace or the people, or anything of another
 * workspace (the caller reads only this version's files from this workspace's
 * storage). A theme folder that was converted on import exports as Cue's own
 * format. Pure; checked by utils/__checks__/pack-export.check.ts.
 */

/** The manifest as `pack.json` (format 1), in the shape utils/packManifest.ts reads. */
export function packJsonOf(m: PackManifest): Record<string, unknown> {
  const presets = { moments: m.moments, lowerThirds: m.lowerThirds, ticker: m.ticker };
  if (m.look) return { format: 1, kind: 'look', id: m.id, name: m.name, version: m.version, legal: m.legal, look: m.look, presets };
  // A pack made in Cue's builder: its own files are named `@self/<path>`, so the version key (the pack origin address) never leaves.
  if (m.build) return { format: 1, kind: 'build', id: m.id, name: m.name, version: m.version, legal: m.legal, build: JSON.parse(JSON.stringify(m.build).replace(/@pack\/[0-9a-f]{32}\//g, '@self/')) as unknown, presets };
  return {
    format: 1, id: m.id, name: m.name, version: m.version, legal: m.legal, contract: m.contract,
    brand: { accent: m.accent, tokens: m.tokens }, palettes: m.palettes, copy: m.copy, webcam: m.webcam, chatSlot: m.chatSlot,
    presets, css: m.css, options: m.options,
    slots: Object.fromEntries(Object.entries(m.slots).map(([slot, s]) => [slot, { entry: s.entry }])),
    stinger: m.stinger, fallback: m.fallback,
  };
}

/** Files the export writes itself: an imported pack.json or theme.json is replaced by the one made from the manifest. */
const OWN = new Set(['pack.json', 'theme.json']);

export function exportPackZip(m: PackManifest, files: Array<{ path: string; data: Buffer }>): Buffer {
  const kept = m.look ? [] : files.filter((f) => !OWN.has(f.path));
  return writeStoredZip([{ path: 'pack.json', data: Buffer.from(JSON.stringify(packJsonOf(m), null, 1), 'utf8') }, ...kept]);
}

/** A safe download name: the pack id and version only. */
export const exportName = (m: Pick<PackManifest, 'id' | 'version'>): string => `${m.id.replace(/[^a-z0-9-]/g, '')}-${m.version.replace(/[^\d.]/g, '')}.cuepack`;
