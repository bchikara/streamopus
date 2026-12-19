'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, FolderOpen, Paintbrush, Upload } from 'lucide-react';
import { cancelImport, confirmImport, latestOf, listImported, sendImport, zipFolder, type ImportedPack, type PackRights, type PackVersion, type PendingImport } from '@/lib/packs/imported';
import { SceneRenderer } from '@/components/stage/SceneRenderer';
import { SHOW_PACKS, packById, packBrand, packHero } from '@/lib/packs';
import { builtPack } from '@/lib/packs/built';
import { setWorkspacePacks } from '@/lib/packs/useWorkspacePacks';
import type { ShowPack } from '@/lib/packs/types';
import { assetUrl } from '@/lib/stage/assets';
import { lookPreviewBrand } from '@/lib/packs/lookFile';
import { CARD_NEW, CARD_PICK, FOCUS } from '../../ui';
import { Checking, Refused, ScanSheet } from './ImportSheet';
import { PackActions, Takedowns } from './PackManage';

/**
 * The gallery's "Yours" row (docs/THEME_PACKS.md 7.5): imported packs, each
 * marked Private with its version, and an Import card at the end (the "+"
 * tile at the end of Figma's and Canva's own-file rows). Import takes a
 * `.cuepack` or a theme folder; the folder is zipped here and goes through the
 * same server checks. The scan sheet replaces the row in place, no second
 * dialog; once added, the pack appears in the row (the resolved state).
 */

type Step = { k: 'idle' } | { k: 'checking'; name: string } | { k: 'scan'; pending: PendingImport } | { k: 'refused'; message: string; problems: string[] };

/** A look pack is drawn as its base pack's Starting soon in the creator's colours and fonts. */
function LookSwatch({ v }: { v: PackVersion }) {
  const base = packById(v.manifest.look?.base);
  if (!base || !v.manifest.look) return null;
  return <span aria-hidden className="pointer-events-none block overflow-hidden rounded-[12px]"><SceneRenderer tiles={[]} scene={packHero(base)} mode="edit" brand={lookPreviewBrand(base, v.manifest.look)} /></span>;
}

/** A pack made in the builder is drawn as its own Starting soon. */
function BuiltSwatch({ v }: { v: PackVersion }) {
  const pack = builtPack(v);
  if (!pack) return null;
  return <span aria-hidden className="pointer-events-none block overflow-hidden rounded-[12px]"><SceneRenderer tiles={[]} scene={packHero(pack)} mode="edit" asset={assetUrl} brand={packBrand(pack)} /></span>;
}

export function Swatches({ v }: { v: PackVersion }) {
  if (v.manifest.look) return <LookSwatch v={v} />;
  if (v.manifest.build) return <BuiltSwatch v={v} />;
  const tokens = v.manifest.tokens ?? {};
  const colors = [v.manifest.accent, ...Object.values(tokens)].slice(0, 6);
  return (
    <span aria-hidden className="relative block aspect-video overflow-hidden rounded-[12px]" style={{ background: tokens.ink ?? '#0A0A0A' }}>
      <span className="absolute inset-x-4 bottom-4 flex gap-1.5">{colors.map((c, i) => <span key={`${c}-${i}`} className="h-6 flex-1 rounded-[6px]" style={{ background: c }} />)}</span>
      <span className="absolute left-4 top-4 font-tape-display text-[22px] font-medium" style={{ color: tokens.paper ?? '#FFFFFF' }}>{v.manifest.name}</span>
    </span>
  );
}

function PackCard({ pack, onOpen, disabled, can, onPacks }: { pack: ImportedPack; onOpen: (v: PackVersion) => void; disabled: boolean; can: PackRights; onPacks: (p: ImportedPack[]) => void }) {
  const v = latestOf(pack) ?? pack.versions[0];
  if (!v) return null;
  const off = pack.status === 'disabled';
  const look = v.manifest.look ? packById(v.manifest.look.base) : undefined;
  return (
    <li className="flex flex-col">
      <button type="button" disabled={disabled || off} onClick={() => onOpen(v)} className={`flex w-full flex-col text-left disabled:opacity-60 ${CARD_PICK}`} data-imported-pack={pack.slug}>
        <Swatches v={v} />
        <span className="mt-3 flex flex-wrap items-center gap-2 px-1.5">
          <span className="font-tape-display text-[20px] font-medium leading-tight">{pack.name}</span>
          <span className="rounded-full bg-[#F6F7F8] px-2 py-0.5 text-[11px] font-semibold">Private</span>
          <span className="text-[12px] text-[#6B6F76]">v{v.version}</span>
        </span>
        <span className="mt-1 block px-1.5 text-[14px] text-[#4A4E55]">{off ? 'Turned off by an admin' : look ? `${look.name} with your colours and words, no code` : v.manifest.build ? 'Five screens made in Cue, no code' : `${Object.keys(v.manifest.slots).length} scenes, imported`}</span>
        {!off && <span className="mt-3 flex items-center gap-1.5 px-1.5 pb-1 text-[14px] font-semibold text-[#6B6F76]">Preview <ArrowRight size={15} aria-hidden /></span>}
      </button>
      <PackActions pack={pack} can={can} onPacks={onPacks} />
    </li>
  );
}

function ImportCard({ onFile, onFolder, disabled }: { onFile: (f: File) => void; onFolder: (files: File[]) => void; disabled: boolean }) {
  const file = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  useEffect(() => { folder.current?.setAttribute('webkitdirectory', ''); }, []);
  return (
    <li className={`flex min-h-[220px] flex-col items-center justify-center gap-2 p-4 text-center ${CARD_NEW}`}>
      <Upload size={22} aria-hidden />
      <span className="font-tape-display text-[20px] font-medium">Import</span>
      <span className="text-[14px] text-[#4A4E55]">Your own theme, private to this workspace</span>
      <span className="mt-1 flex flex-wrap justify-center gap-2">
        <button type="button" disabled={disabled} onClick={() => file.current?.click()} className={`rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[13px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`}>.cuepack file</button>
        <button type="button" disabled={disabled} onClick={() => folder.current?.click()} className={`inline-flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[13px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`}><FolderOpen size={14} aria-hidden /> Theme folder</button>
      </span>
      <input ref={file} type="file" accept=".cuepack,.zip,application/zip" className="sr-only" aria-label="Choose a .cuepack file" data-pack-file
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
      <input ref={folder} type="file" multiple className="sr-only" aria-label="Choose a theme folder" data-pack-folder
        onChange={(e) => { const fs = Array.from(e.target.files ?? []); e.target.value = ''; if (fs.length) onFolder(fs); }} />
    </li>
  );
}

/**
 * "Make your own" (docs/THEME_PACKS.md 13): one press on a starting point
 * makes a setup from it and opens the scene editor with "Save as pack" as its
 * main action (Canva's "Create a design" from a template, Keynote's theme
 * chooser before "Save Theme"). Blank starts from five plain screens.
 */
function MakeOwnCard({ onMake, disabled }: { onMake: (base: ShowPack | null) => void; disabled: boolean }) {
  const chip = `rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[13px] font-medium hover:bg-[#F6F7F8] disabled:opacity-50 ${FOCUS}`;
  return (
    <li className={`flex min-h-[220px] flex-col items-center justify-center gap-2 p-4 text-center ${CARD_NEW}`} data-make-own>
      <Paintbrush size={22} aria-hidden />
      <span className="font-tape-display text-[20px] font-medium">Make your own</span>
      <span className="text-[14px] text-[#4A4E55]">Design every screen and the stinger, then save it as a private pack</span>
      <span className="mt-1 flex flex-wrap justify-center gap-1.5" role="group" aria-label="Start from">
        <button type="button" disabled={disabled} onClick={() => onMake(null)} className={chip}>Blank</button>
        {SHOW_PACKS.map((p) => <button key={p.id} type="button" disabled={disabled} onClick={() => onMake(p)} className={chip}>{p.name}</button>)}
      </span>
    </li>
  );
}

export function YourPacks({ open, busy, onOpen, onMake }: { open: boolean; busy: boolean; onOpen: (v: PackVersion) => void; /** Make your own: a setup from a starting point, straight into the scene editor. */ onMake?: (base: ShowPack | null) => void }) {
  const [packs, setPacks] = useState<ImportedPack[]>([]);
  const [off, setOff] = useState(false);
  const [can, setCan] = useState<PackRights>({ manage: false, edit: false });
  const [changes, setChanges] = useState(0);
  const [step, setStep] = useState<Step>({ k: 'idle' });
  const [adding, setAdding] = useState(false);
  useEffect(() => { if (open) void listImported().then((r) => { setPacks(r.packs); setOff(r.off); setCan(r.can); setWorkspacePacks(r.packs); }); else setStep({ k: 'idle' }); }, [open]);
  const onPacks = (next: ImportedPack[]) => { setPacks(next); setChanges((n) => n + 1); setWorkspacePacks(next); };
  if (off) return null;

  const scan = async (blob: Blob, name: string) => {
    setStep({ k: 'checking', name });
    const r = await sendImport(blob, name);
    setStep(r.ok ? { k: 'scan', pending: r.pending } : { k: 'refused', message: r.message, problems: r.problems });
  };
  const add = async (p: PendingImport) => {
    setAdding(true);
    const next = await confirmImport(p.id);
    setAdding(false);
    if (next) { onPacks(next); setStep({ k: 'idle' }); } else setStep({ k: 'refused', message: 'That import has expired. Import the pack again.', problems: [] });
  };
  const cancel = (p: PendingImport) => { void cancelImport(p.id); setStep({ k: 'idle' }); };

  return (
    <section aria-label="Your packs" className="mb-6">
      <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-[0.06em] text-[#6B6F76]">Yours</h3>
      {step.k === 'checking' && <Checking name={step.name} />}
      {step.k === 'scan' && <ScanSheet pending={step.pending} busy={adding} onAdd={() => void add(step.pending)} onCancel={() => cancel(step.pending)} />}
      {step.k === 'refused' && <Refused message={step.message} problems={step.problems} onRetry={() => setStep({ k: 'idle' })} />}
      {step.k === 'idle' && (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {packs.map((p) => <PackCard key={p.id} pack={p} onOpen={onOpen} disabled={busy} can={can} onPacks={onPacks} />)}
          {onMake && can.edit && <MakeOwnCard disabled={busy} onMake={onMake} />}
          <ImportCard disabled={busy} onFile={(f) => void scan(f, f.name)} onFolder={(fs) => void zipFolder(fs).then((z) => scan(z, `${(fs[0] as File & { webkitRelativePath?: string }).webkitRelativePath?.split('/')[0] || 'theme'}.zip`))} />
        </ul>
      )}
      {step.k === 'idle' && can.manage && <Takedowns packs={packs} refreshKey={changes} />}
    </section>
  );
}
