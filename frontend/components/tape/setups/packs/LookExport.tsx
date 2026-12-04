'use client';

import { useEffect, useState } from 'react';
import { Download, Loader2, RefreshCw } from 'lucide-react';
import type { Brand } from '@/lib/stage/brand';
import type { LookInfo } from '@/lib/packs/look';
import { exportImported, listImported, setupImport, updateSetupPack, type ImportedPack } from '@/lib/packs/imported';
import { lookPackJson, lookPackZip, saveFile } from '@/lib/packs/lookFile';
import type { BuiltEntry } from '@/lib/packs/built';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP } from '../../ui';
import { listSetups, type Setup } from '../api';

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

/** A setup made from an imported pack: which pack and version, "Update to x.y.z" when a newer one was added, and Export. */
export function ImportedLook({ setup, onSetup }: { setup: Setup; onSetup: (s: Setup) => void }) {
  const [packs, setPacks] = useState<ImportedPack[] | null>(null);
  const [busy, setBusy] = useState<'update' | 'export' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void listImported().then((r) => setPacks(r.packs)); }, []);
  const found = packs ? setupImport(setup.scenes, packs) : null;
  if (!found) return null;
  const { pack, version, update } = found;

  const doUpdate = async () => {
    if (!update) return;
    setBusy('update'); setError(null); setNote(null);
    const r = await updateSetupPack(pack.id, setup.id);
    const fresh = r.error ? null : (await listSetups())?.find((s) => s.id === setup.id);
    setBusy(null);
    if (!fresh) { setError(r.error ?? 'Updated, but could not load the setup again. Reload the page.'); return; }
    onSetup(fresh);
    setNote(`Updated to ${r.version ?? update.version}.`);
  };
  const doExport = async () => {
    setBusy('export'); setError(null); setNote(null);
    const r = await exportImported(pack.id, version.id);
    setBusy(null);
    if ('error' in r) { setError(r.error); return; }
    saveFile(r.blob, r.name);
    setNote(`Saved ${r.name}.`);
  };
  return (
    <section aria-label="Your imported pack" className="space-y-3">
      <div>
        <p className={H}>Your show pack</p>
        <p className="font-tape-display text-[26px] font-medium leading-tight">{pack.name} <span className={CHIP}>{version.version}</span> <span className={CHIP}>Private</span></p>
        {pack.status === 'disabled' && <p className="text-[14px] text-[#4A4E55]">An owner or admin turned this pack off. Its scenes show a plain background until it is back on.</p>}
      </div>
      {update && pack.status === 'active' && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-[16px] border-[1.5px] border-black bg-white p-3 text-[14px]">
          <RefreshCw size={16} aria-hidden />
          <span className="min-w-0 flex-1"><b>{pack.name} {update.version}</b> was added. This setup uses {version.version}.</span>
          <button type="button" disabled={busy !== null} onClick={() => void doUpdate()} className={BTN_PRIMARY_SM}>{busy === 'update' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}Update to {update.version}</button>
        </div>
      )}
      {pack.status === 'active' && <button type="button" disabled={busy !== null} onClick={() => void doExport()} className={BTN_SECONDARY}>{busy === 'export' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Download size={14} aria-hidden />} Export {version.version} as .cuepack</button>}
      <p role="status" aria-live="polite" className="min-h-5 text-[13px] text-[#4A4E55]">{note}</p>
      {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
    </section>
  );
}
