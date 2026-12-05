'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Palette, RefreshCw } from 'lucide-react';
import { SceneRenderer } from '@/components/stage/SceneRenderer';
import { assetUrl } from '@/lib/stage/assets';
import { COLOR_TOKENS, DEFAULT_BRAND, FONTS, TOKEN_LABEL, fontsHref, type Brand } from '@/lib/stage/brand';
import type { Scene } from '@/lib/stage/scene';
import { lookBrand, readLook, resetLayer, restoreRemoved, type LookInfo } from '@/lib/packs/look';
import { packBrand } from '@/lib/packs';
import type { ShowPack } from '@/lib/packs/types';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_PRIMARY_SM, CHIP, FOCUS, INPUT, LIST_CARD } from '../ui';
import { EmptyState } from '../states/EmptyState';
import { sample } from './scenes/EditorCanvas';
import { FilePick } from './scenes/SourceFields';
import { saveScenes, type Setup } from './api';
import { saveLook, type LookIntent } from './lookApi';
import { ChangePackDialog } from './packs/ChangePackDialog';
import { ExportBuilt, ExportImported, ExportLook, UntaggedImport } from './packs/LookExport';
import { useWorkspacePacks } from '@/lib/packs/useWorkspacePacks';
import { builtEntry } from '@/lib/packs/built';

/**
 * A setup's Look tab (docs/THEME_PACKS.md section 7.3): the show pack level
 * of the brand. Pattern: Google Slides' theme panel (pick a theme, then its
 * colour variants, content kept) with Figma's overrides (a moved layer is
 * marked and can be reset) and library updates (an "update available" row,
 * reviewed before it applies). Every choice here saves at once, like the
 * theme panel (only the choice is sent; the server builds the scenes); the Brand tab stays the full token editor with its own Save,
 * so the two are linked, not merged (two save models in one screen confuse).
 */

const H = 'text-[13px] font-semibold uppercase tracking-[0.06em] text-[#6B6F76]';
type State = 'idle' | 'saving' | 'saved' | 'error';

function Words({ pack, info, onSave }: { pack: ShowPack; info: LookInfo; onSave: (values: Record<string, string>) => void }) {
  const [values, setValues] = useState(info.values);
  useEffect(() => setValues(info.values), [info.values]);
  return (
    <section className="space-y-2">
      <h2 className={H}>Words</h2>
      {pack.fields.map((f) => (
        <label key={f.key} className="block text-[13px] text-[#4A4E55]">{f.label}
          <input value={values[f.key] ?? ''} maxLength={f.max} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} onBlur={() => { if (values[f.key] !== info.values[f.key]) onSave(values); }} className={`${INPUT} mt-1`} />
        </label>
      ))}
    </section>
  );
}

function Colours({ pack, info, brand, onTune }: { pack: ShowPack; info: LookInfo; brand: Brand; onTune: (t: Omit<LookIntent, 'mode' | 'packId'>) => void }) {
  const [open, setOpen] = useState(false);
  // The token editor shows when asked for, or when the colours already are the creator's own.
  const custom = open || info.palette === null;
  return (
    <section className="space-y-2">
      <h2 className={H}>Colours</h2>
      <div role="radiogroup" aria-label="Palette" className="flex flex-wrap gap-1.5">
        {pack.palettes.map((p) => {
          const c = packBrand(pack, { palette: p.id }).colors;
          return (
            <button key={p.id} type="button" role="radio" aria-checked={info.palette === p.id} onClick={() => { setOpen(false); onTune({ palette: p.id }); }} className={`flex items-center gap-1.5 rounded-full border-[1.5px] border-black px-3 py-1.5 text-[14px] font-medium aria-checked:bg-black aria-checked:text-white ${FOCUS}`}>
              <span aria-hidden className="flex">{[c.accent, c.primary, c.background].map((x) => <span key={x} className="-ml-1 h-3.5 w-3.5 rounded-full ring-2 ring-white first:ml-0" style={{ background: x }} />)}</span>{p.name}
            </button>
          );
        })}
        <button type="button" role="radio" aria-checked={info.palette === null} onClick={() => setOpen(true)} className={`flex items-center gap-1.5 rounded-full border-[1.5px] border-black px-3 py-1.5 text-[14px] font-medium aria-checked:bg-black aria-checked:text-white ${FOCUS}`}><Palette size={14} aria-hidden /> Your own</button>
      </div>
      {custom && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {COLOR_TOKENS.map((t) => (
            <label key={t} className="flex items-center gap-2 rounded-[12px] border-[1.5px] border-[#E3E5E8] p-2 text-[14px]">
              <input type="color" value={brand.colors[t].slice(0, 7)} onChange={(e) => onTune({ colors: { [t]: e.target.value } })} className="h-8 w-10 rounded-[8px]" />{TOKEN_LABEL[t]}
            </label>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * An imported pack's palettes (docs/THEME_PACKS.md 15): names its own code
 * draws, so no swatches and no "Your own"; one press applies (Figma's variable
 * modes, as the Colours row above).
 */
function ThemePalettes({ pack, info, onTune }: { pack: ShowPack; info: LookInfo; onTune: (t: Omit<LookIntent, 'mode' | 'packId'>) => void }) {
  if (!pack.palettes.length) return null;
  return (
    <section className="space-y-2">
      <h2 className={H}>Palette</h2>
      <div role="radiogroup" aria-label="Palette" className="flex flex-wrap gap-1.5">
        {pack.palettes.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={info.palette === p.id} onClick={() => onTune({ palette: p.id })} className={`rounded-full border-[1.5px] border-black px-3 py-1.5 text-[14px] font-medium aria-checked:bg-black aria-checked:text-white ${FOCUS}`}>{p.name}</button>
        ))}
      </div>
      <p className="text-[13px] text-[#6B6F76]">Drawn by {pack.name} itself, on every screen it has.</p>
    </section>
  );
}

function Edited({ info, onReset, onRestore }: { info: LookInfo; onReset: (sceneId: string, layerId: string) => void; onRestore: () => void }) {
  if (!info.edited.length && !info.removed) return null;
  return (
    <section className="space-y-2">
      <h2 className={H}>Changed by you</h2>
      <ul className={LIST_CARD}>
        {info.edited.map((e) => (
          <li key={e.layerId} className="flex items-center gap-2 px-4 py-2.5 text-[14px]">
            <span className="min-w-0 flex-1 truncate"><b>{e.layerName}</b> in {e.sceneName}</span><span className={CHIP}>edited</span>
            <button type="button" onClick={() => onReset(e.sceneId, e.layerId)} className={BTN_SECONDARY}>Reset to pack</button>
          </li>
        ))}
        {info.removed > 0 && (
          <li className="flex items-center gap-2 px-4 py-2.5 text-[14px]">
            <span className="min-w-0 flex-1">{info.removed} pack layer{info.removed === 1 ? '' : 's'} you deleted</span>
            <button type="button" onClick={onRestore} className={BTN_SECONDARY}>Bring back</button>
          </li>
        )}
      </ul>
      <p className="text-[13px] text-[#6B6F76]">Pack updates leave these as you left them.</p>
    </section>
  );
}

function PackHeader({ info, onChange, onUpdate }: { info: LookInfo; onChange: () => void; onUpdate: () => void }) {
  const pack = info.pack!;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto min-w-0">
          <p className={H}>Show pack</p>
          <p className="font-tape-display text-[26px] font-medium leading-tight">{pack.name} <span className={CHIP}>{info.version ?? pack.version}</span></p>
          <p className="text-[14px] text-[#4A4E55]">{pack.mood}</p>
        </div>
        <button type="button" onClick={onChange} className={BTN_SECONDARY}>Change pack</button>
      </div>
      {info.update && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-[16px] border-[1.5px] border-black bg-white p-3 text-[14px]">
          <RefreshCw size={16} aria-hidden />
          <span className="min-w-0 flex-1"><b>Update available:</b> {pack.name} {info.update} (this setup has {info.version}). Layers you moved stay as they are.</span>
          <button type="button" onClick={onUpdate} className={BTN_PRIMARY_SM}>Review update</button>
        </div>
      )}
    </div>
  );
}

export function LookPanel({ setup, brands, onBrands, onSetup }: { setup: Setup; brands: Brand[]; onBrands: (b: Brand[]) => void; onSetup: (s: Setup) => void }) {
  const current = brands.find((b) => b.id === setup.brandId) ?? null;
  // Packs made in the builder are found once the workspace's packs are loaded (lib/packs/built.ts).
  const { tick } = useWorkspacePacks();
  const info = useMemo(() => readLook(setup.scenes, current), [setup.scenes, current, tick]); // eslint-disable-line react-hooks/exhaustive-deps -- tick re-reads the pack registry
  const entry = builtEntry(info.pack?.id);
  const built = entry?.kind === 'built' ? entry : undefined;
  // An imported pack: the version the setup's scenes use, for its Export (updates go through "Review update").
  const importedAt = entry?.kind === 'imported' && entry.status === 'active' ? entry.versions.find((v) => v.version === info.version && v.status === 'active') : undefined;
  const [state, setState] = useState<State>('idle');
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'change' | 'update' | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const pack = info.pack;
  // An imported pack switched to with Change pack: its screens draw themselves, so it has no colours, words or fonts here.
  const tunable = Boolean(pack && !pack.imported);
  const brand = current ?? (pack ? lookBrand(pack, undefined, null) : DEFAULT_BRAND);
  const preview = setup.scenes.find((s) => s.pack?.slot === 'startingSoon') ?? setup.scenes.find((s) => s.pack) ?? setup.scenes[0];
  // A setup made from an imported pack: its screens are theme layers (lib/packs/imported.ts).
  const imported = (!pack || Boolean(pack.imported)) && setup.scenes.some((s) => s.layers.some((l) => l.type === 'theme'));

  const apply = async (intent: LookIntent): Promise<boolean> => {
    setState('saving'); setError(null);
    const r = await saveLook(setup.id, intent, setup.scenesRev ?? 0);
    if (r.conflict) onSetup(r.conflict);
    if (!r.setup || !r.brand) { setState('error'); setError(r.error ?? 'Could not change the look.'); return false; }
    onSetup(r.setup);
    onBrands(brands.some((x) => x.id === r.brand!.id) ? brands.map((x) => (x.id === r.brand!.id ? r.brand! : x)) : [...brands, r.brand]);
    setState('saved');
    return true;
  };
  const applyChange = async (i: LookIntent) => { if (await apply(i)) setDialog(null); };
  const tune = (t: Omit<LookIntent, 'mode' | 'packId'>) => { if (pack) void apply({ mode: 'tune', packId: pack.id, version: pack.version, ...t }); };
  // Per-layer fixes are ordinary scene edits (the creator's own action), saved like the scene editor saves.
  const editScenes = async (scenes: Scene[]) => {
    setState('saving');
    const r = await saveScenes(setup.id, scenes, setup.scenesRev ?? 0);
    if (r.setup) { onSetup(r.setup); setState('saved'); } else { if (r.conflict) onSetup(r.conflict); setState('error'); setError(r.error ?? 'These scenes changed elsewhere. Try again.'); }
  };
  const resetLook = () => {
    if (!pack) return;
    setConfirmReset(false);
    const defaults = Object.fromEntries(pack.fields.map((f) => [f.key, f.value]));
    tune({ palette: pack.palettes[0]?.id, fonts: pack.brand.fonts, fields: defaults });
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <link rel="stylesheet" href={fontsHref(DEFAULT_BRAND, [...FONTS])} />
      <div className="space-y-6">
        {imported && !pack && <UntaggedImport setup={setup} />}
        {!pack && !imported && info.packId && <p className="rounded-[14px] bg-[#F6F7F8] p-3 text-[14px] text-[#4A4E55]">This setup was made with a show pack Cue no longer offers. Its scenes keep working; pick another pack to restyle them.</p>}
        {!pack && !imported && (
          <EmptyState icon={<Palette size={20} />} title="No show pack on this setup." body="A show pack restyles every pack scene at once: art, colours, fonts and a stinger. Your own scenes and layers stay."
            action={<button type="button" onClick={() => setDialog('change')} className={BTN_PRIMARY}>Use a show pack</button>} />
        )}
        {pack && <PackHeader info={info} onChange={() => setDialog('change')} onUpdate={() => setDialog('update')} />}
        {tunable && pack && <Colours pack={pack} info={info} brand={brand} onTune={tune} />}
        {pack?.imported && <ThemePalettes pack={pack} info={info} onTune={tune} />}
        {pack?.imported && entry && importedAt && <ExportImported packId={entry.packId} versionId={importedAt.id} version={importedAt.version} />}
        {tunable && pack && <Words pack={pack} info={info} onSave={(v) => tune({ fields: v })} />}
        {tunable && (
          <section className="grid grid-cols-2 gap-3">
            <h2 className={`${H} col-span-2`}>Fonts</h2>
            {(['heading', 'body'] as const).map((k) => (
              <label key={k} className="block text-[13px] text-[#4A4E55]">{k === 'heading' ? 'Headings' : 'Body and name tags'}
                <select value={brand.fonts[k]} onChange={(e) => tune({ fonts: { [k]: e.target.value } })} className={`${INPUT} mt-1`} style={{ fontFamily: `'${brand.fonts[k]}'` }}>
                  {FONTS.map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
              </label>
            ))}
          </section>
        )}
        {tunable && (
          <section className="space-y-2">
            <h2 className={H}>Logo</h2>
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- the creator's own uploaded file */}
              {brand.logo ? <img src={assetUrl(brand.logo)} alt="Brand logo" className="h-12 max-w-[140px] rounded-[8px] bg-[#F1F2F4] object-contain p-1" /> : <span className="text-[14px] text-[#6B6F76]">No logo yet.</span>}
              <div className="w-40"><FilePick want="image" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" label={brand.logo ? 'Replace logo' : 'Upload logo'} onFiles={(u) => { if (u[0]) tune({ logo: u[0] }); }} /></div>
            </div>
          </section>
        )}
        {tunable && (built ? <ExportBuilt entry={built} /> : <ExportLook info={info} brand={brand} />)}
        {pack && <Edited info={info} onReset={(sid, lid) => void editScenes(resetLayer(setup.scenes, sid, lid, info.values))} onRestore={() => void editScenes(restoreRemoved(setup.scenes, info.values))} />}
        {tunable && pack && (
          <div className="flex flex-wrap items-center gap-3 border-t border-[#E3E5E8] pt-4">
            {!confirmReset
              ? <button type="button" onClick={() => setConfirmReset(true)} className={BTN_SECONDARY}>Reset look to {pack.name}</button>
              : <span role="alertdialog" aria-label="Reset the look?" className="flex flex-wrap items-center gap-2 text-[14px]">Colours, fonts and words go back to {pack.name}. Your logo stays.
                  <button type="button" onClick={resetLook} className={BTN_PRIMARY_SM}>Reset</button>
                  <button type="button" autoFocus onClick={() => setConfirmReset(false)} className={BTN_SECONDARY}>Keep</button>
                </span>}
            <Link href={`/dashboard/setups?setup=${setup.id}&mode=brand`} className={`ml-auto inline-flex items-center gap-1 text-[14px] font-medium underline ${FOCUS}`}>Name tags, frames and handles in Brand <ArrowRight size={14} aria-hidden /></Link>
          </div>
        )}
        <p role="status" aria-live="polite" className="min-h-5 text-[14px] text-[#4A4E55]">{state === 'saving' ? 'Saving…' : state === 'saved' ? <span className="inline-flex items-center gap-1"><Check size={15} aria-hidden /> Saved. Live shows using this setup follow.</span> : null}</p>
        {state === 'error' && error && !dialog && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
      </div>
      <div className="lg:sticky lg:top-6 lg:self-start">
        <p className={`${H} mb-2`}>Preview: {preview?.name}</p>
        <div className="overflow-hidden rounded-[14px] shadow-[0_0_0_1px_rgba(0,0,0,0.08)]">
          {preview && <SceneRenderer tiles={sample(3)} scene={preview} scenes={setup.scenes} mode="edit" asset={assetUrl} brand={brand} />}
        </div>
      </div>
      <ChangePackDialog open={dialog !== null} mode={dialog ?? 'change'} scenes={setup.scenes} brand={current} info={info} busy={state === 'saving'} error={dialog && state === 'error' ? error : null} onClose={() => setDialog(null)} onApply={(c) => void applyChange(c)} />
    </div>
  );
}
