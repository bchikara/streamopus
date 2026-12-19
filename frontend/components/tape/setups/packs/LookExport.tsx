'use client';

import { useEffect, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import type { Brand } from '@/lib/stage/brand';
import type { LookInfo } from '@/lib/packs/look';
import { exportImported, listImported, setupImport, type ImportedPack } from '@/lib/packs/imported';
import { lookPackJson, lookPackZip, saveFile } from '@/lib/packs/lookFile';
import type { BuiltEntry } from '@/lib/packs/built';
import { BTN_SECONDARY, CHIP } from '../../ui';
import type { Setup } from '../api';

/**
 * The Look tab's pack file actions (docs/THEME_PACKS.md 10.4 and 11.3).
 * Patterns: VS Code's extension row ("Update to x.y.z" right on the item that
 * is out of date, one press, then the new version shows; no separate update
 * screen) and Figma's / Canva's "Export" (a secondary button that saves a
 * file; the resolved state names the file that was saved). Every state is
 * one calm line; red only when the action failed.
 */

const H = 'text-[13px] font-semibold uppercase tracking-[0.06em] text-[#6B6F76]';

/** A built-in pack with the creator's choices, saved as a code-free .cuepack in the browser (nothing leaves but the choices). */
export function ExportLook({ info, brand }: { info: LookInfo; brand: Brand }) {
  const [saved, setSaved] = useState<string | null>(null);
  const json = lookPackJson(info, brand);
  if (!json) return null;
  const save = () => {
    const name = `${json.id}.cuepack`;
    saveFile(new Blob([lookPackZip(json) as BlobPart], { type: 'application/zip' }), name);
    setSaved(name);
  };
  return (
    <section className="space-y-2">
      <h2 className={H}>Share this look</h2>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} className={BTN_SECONDARY}><Download size={14} aria-hidden /> Export as .cuepack</button>
        <p role="status" aria-live="polite" className="text-[13px] text-[#4A4E55]">{saved ? `Saved ${saved}.` : 'Your colours, fonts and words, with no code. Your logo and handles stay here.'}</p>
      </div>
    </section>
  );
}

/** A pack made in the builder: its latest version as a .cuepack (the server writes it; no keys or ids). */
export function ExportBuilt({ entry }: { entry: BuiltEntry }) {
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const r = await exportImported(entry.packId, entry.versionId);
    setBusy(false);
    if ('error' in r) { setNote(r.error); return; }
    saveFile(r.blob, r.name);
    setNote(`Saved ${r.name}.`);
  };
  return (
    <section className="space-y-2">
      <h2 className={H}>Your pack</h2>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy} onClick={() => void save()} className={BTN_SECONDARY}>{busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Download size={14} aria-hidden />} Export {entry.pack.version} as .cuepack</button>
        <p role="status" aria-live="polite" className="text-[13px] text-[#4A4E55]">{note ?? 'Made in Cue: its scenes, pictures and videos, with no code. Private to this workspace.'}</p>
      </div>
    </section>
  );
}

/**
 * An imported pack's version as a .cuepack (the server writes it from the
 * stored version: its own files and a pack.json, no keys or ids). Shown in the
 * Look tab whenever the setup's pack is imported; updates go through "Review
 * update" (the server-built look rules), so there is one update path.
 */
export function ExportImported({ packId, versionId, version }: { packId: string; versionId: string; version: string }) {
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setError(null); setNote(null);
    const r = await exportImported(packId, versionId);
    setBusy(false);
    if ('error' in r) { setError(r.error); return; }
    saveFile(r.blob, r.name);
    setNote(`Saved ${r.name}.`);
  };
  return (
    <section aria-label="Your imported pack" className="space-y-2">
      <h2 className={H}>Your pack</h2>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy} onClick={() => void save()} className={BTN_SECONDARY}>{busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Download size={14} aria-hidden />} Export {version} as .cuepack</button>
        <p role="status" aria-live="polite" className="text-[13px] text-[#4A4E55]">{note ?? 'Imported, private to this workspace. Its own files, no keys.'}</p>
      </div>
      {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
    </section>
  );
}

/**
 * A setup whose theme layers name an imported pack but carry no pack tag (the
 * server tags them lazily while the pack is on; docs/THEME_PACKS.md 15): which
 * pack and version, and why it is not restyled (turned off). No update here:
 * once tagged, the Look tab's "Review update" is the one path.
 */
export function UntaggedImport({ setup }: { setup: Setup }) {
  const [packs, setPacks] = useState<ImportedPack[] | null>(null);
  useEffect(() => { void listImported().then((r) => setPacks(r.packs)); }, []);
  const found = packs ? setupImport(setup.scenes, packs) : null;
  if (!found) return null;
  const { pack, version } = found;
  return (
    <section aria-label="Your show pack" className="space-y-3">
      <div>
        <p className={H}>Your show pack</p>
        <p className="font-tape-display text-[26px] font-medium leading-tight">{pack.name} <span className={CHIP}>{version.version}</span> <span className={CHIP}>Private</span></p>
        {pack.status === 'disabled' && <p className="text-[14px] text-[#4A4E55]">An owner or admin turned this pack off. Its scenes show a plain background until it is back on.</p>}
      </div>
      {pack.status === 'active' && <ExportImported packId={pack.id} versionId={version.id} version={version.version} />}
    </section>
  );
}
