'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BTN_PRIMARY_SM } from '../ui';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { Check, Plus, Trash2 } from 'lucide-react';
import { SceneRenderer } from '@/components/stage/SceneRenderer';
import { assetUrl } from '@/lib/stage/assets';
import { COLOR_TOKENS, DEFAULT_BRAND, FONTS, TOKEN_LABEL, fontsHref, type Brand, type NameTagStyle } from '@/lib/stage/brand';
import { BrandContext, ColorField } from './scenes/ColorField';
import { sample } from './scenes/EditorCanvas';
import { FilePick } from './scenes/SourceFields';
import { deleteBrand, makeDefaultBrand, saveBrand, setSetupBrand, type Setup } from './api';
import { HandlesSection } from './HandlesSection';
import { ContrastNote, DarkLogo, FontUploads, KitStatus, VoiceNotes } from './BrandKitExtras';

/**
 * A setup's brand kit (docs/setups/02 and 05). Pattern: Canva's brand kit and
 * StreamYard's brand panel, where the controls sit on the left and a live
 * preview of a real scene on the right, so every change is judged on the
 * picture. One brand can be shared by many setups; scenes refer to it through
 * tokens, so a change here recolours every scene, name tag, frame and widget.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const FIELD = 'w-full rounded-[12px] border-[1.5px] border-[#D5D8DC] bg-white px-3 py-2 text-[15px] focus:border-black focus:outline-none';
const H = 'text-[13px] font-semibold uppercase tracking-[0.06em] text-[#6B6F76]';
const TAGS: Array<{ id: NameTagStyle; label: string }> = [{ id: 'bar', label: 'Bar' }, { id: 'pill', label: 'Pill' }, { id: 'box', label: 'Box' }, { id: 'minimal', label: 'Minimal' }];
const ALL_FONTS = fontsHref(DEFAULT_BRAND, [...FONTS]);

function TagSample({ style, brand }: { style: NameTagStyle; brand: Brand }) {
  const c = brand.colors;
  const look: Record<NameTagStyle, React.CSSProperties> = {
    bar: { background: 'rgba(11,10,10,0.72)', color: '#fff', borderLeft: `3px solid ${c.accent}`, borderRadius: 6 },
    pill: { background: c.accent, color: c.background, borderRadius: 99 },
    box: { background: c.surface, color: c.text, borderBottom: `3px solid ${c.accent}`, borderRadius: 2 },
    minimal: { color: '#fff', textShadow: '0 1px 4px rgba(0,0,0,.8)' },
  };
  return <span className="inline-block px-2 py-0.5 text-[12px] font-semibold" style={{ fontFamily: `'${brand.fonts.body}'`, ...look[style] }}>Maya Chen</span>;
}

function Editor({ draft, set, onUploaded }: { draft: Brand; set: (b: Brand) => void; onUploaded: (b: Brand) => void }) {
  const patch = (p: Partial<Brand>) => set({ ...draft, ...p });
  const own = (draft.fontFiles ?? []).map((f) => f.family);
  return (
    <fieldset disabled={draft.canEdit === false} className="min-w-0 space-y-6 disabled:opacity-80">
      <label className="block text-[13px] text-[#6B6F76]">Brand name<input value={draft.name} onChange={(e) => patch({ name: e.target.value })} className={`${FIELD} mt-1`} /></label>
      <section className="space-y-2">
        <h2 className={H}>Colours</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {COLOR_TOKENS.map((t) => (
            <label key={t} className="flex items-center gap-2 rounded-[12px] border-[1.5px] border-[#E3E5E8] p-2 text-[14px]">
              <input type="color" value={draft.colors[t].slice(0, 7)} onChange={(e) => patch({ colors: { ...draft.colors, [t]: e.target.value } })} className="h-8 w-10 rounded-[8px]" />
              {TOKEN_LABEL[t]}
            </label>
          ))}
        </div>
        <ContrastNote colors={draft.colors} />
      </section>
      <section className="grid grid-cols-2 gap-3">
        <h2 className={`${H} col-span-2`}>Fonts</h2>
        {(['heading', 'body'] as const).map((k) => (
          <label key={k} className="block text-[13px] text-[#6B6F76]">{k === 'heading' ? 'Headings' : 'Body and name tags'}
            <select value={draft.fonts[k]} onChange={(e) => patch({ fonts: { ...draft.fonts, [k]: e.target.value } })} className={`${FIELD} mt-1`} style={{ fontFamily: `'${draft.fonts[k]}'` }}>
              {own.length > 0 && <optgroup label="Your fonts">{own.map((f) => <option key={f} value={f}>{f}</option>)}</optgroup>}
              {FONTS.map((f) => <option key={f} value={f} style={{ fontFamily: `'${f}'` }}>{f}</option>)}
            </select>
          </label>
        ))}
      </section>
      <section className="space-y-2">
        <h2 className={H}>Name tags</h2>
        <div role="radiogroup" aria-label="Name tag style" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {TAGS.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={draft.nameTag === t.id} tabIndex={draft.nameTag === t.id ? 0 : -1} onClick={() => patch({ nameTag: t.id })}
              className={`flex flex-col items-start gap-2 rounded-[12px] border-[1.5px] p-2.5 text-left text-[13px] font-medium ${draft.nameTag === t.id ? 'border-black' : 'border-[#E3E5E8] hover:border-[#9AA0A8]'} ${FOCUS}`}>
              <span aria-hidden className="grid h-12 w-full place-items-end justify-start rounded-[8px] bg-[#2B2E33] p-1.5"><TagSample style={t.id} brand={draft} /></span>{t.label}
            </button>
          ))}
        </div>
      </section>
      <section className="space-y-3">
        <h2 className={H}>Webcam frame</h2>
        <label className="block text-[13px] text-[#6B6F76]">Corner radius: {draft.frame.radius}px
          <input type="range" min={0} max={48} value={draft.frame.radius} aria-valuetext={`${draft.frame.radius} pixels`} onChange={(e) => patch({ frame: { ...draft.frame, radius: Number(e.target.value) } })} className="mt-1 w-full accent-black" />
        </label>
        <label className="block text-[13px] text-[#6B6F76]">Border: {draft.frame.border ? `${draft.frame.border}px` : 'none'}
          <input type="range" min={0} max={12} value={draft.frame.border} aria-valuetext={draft.frame.border ? `${draft.frame.border} pixels` : 'No border'} onChange={(e) => patch({ frame: { ...draft.frame, border: Number(e.target.value) } })} className="mt-1 w-full accent-black" />
        </label>
        {draft.frame.border > 0 && <BrandContext.Provider value={draft}><ColorField label="Border colour" value={draft.frame.color} onChange={(v) => patch({ frame: { ...draft.frame, color: v } })} /></BrandContext.Provider>}
      </section>
      <HandlesSection handles={draft.handles ?? {}} onChange={(handles) => patch({ handles })} heading={H} />
      <section className="space-y-2">
        <h2 className={H}>Logo</h2>
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- the creator's own uploaded file */}
          {draft.logo ? <img src={assetUrl(draft.logo)} alt="Brand logo" className="h-12 max-w-[140px] rounded-[8px] bg-[#F1F2F4] object-contain p-1" /> : <span className="text-[14px] text-[#6B6F76]">No logo yet. Image sources set to “Brand logo” show it.</span>}
          <div className="w-40"><FilePick want="image" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" label={draft.logo ? 'Replace logo' : 'Upload logo'} onFiles={(u) => u[0] && patch({ logo: u[0] })} /></div>
          {draft.logo && <button type="button" onClick={() => patch({ logo: '' })} className={`text-[13px] underline ${FOCUS}`}>Remove</button>}
        </div>
        <DarkLogo draft={draft} patch={patch} />
      </section>
      <section className="space-y-2">
        <h2 className={H}>Your fonts</h2>
        <FontUploads draft={draft} patch={patch} onUploaded={onUploaded} />
      </section>
      <section className="space-y-2">
        <h2 className={H}>Brand voice</h2>
        <VoiceNotes draft={draft} patch={patch} />
      </section>
    </fieldset>
  );
}

export function BrandPanel({ setup, brands, onBrands, onSetup }: { setup: Setup; brands: Brand[]; onBrands: (b: Brand[]) => void; onSetup: (s: Setup) => void }) {
  const current = brands.find((b) => b.id === setup.brandId) ?? null;
  const [draft, setDraft] = useState<Brand | null>(current);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [confirmDel, setConfirmDel] = useState(false);
  const [createError, setCreateError] = useState('');
  const makeDefault = async () => {
    if (!current?.id || !(await makeDefaultBrand(current.id))) return;
    onBrands(brands.map((b) => ({ ...b, isDefault: b.id === current.id })));
  };
  useEffect(() => { setDraft(current); setState('idle'); }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- reset only when another brand is picked
  const dirty = draft && current && JSON.stringify(draft) !== JSON.stringify(current);
  // A font is saved on upload: unsaved edits stay in the draft, an untouched draft becomes the saved kit.
  const uploaded = (k: Brand) => { onBrands(brands.map((x) => (x.id === k.id ? k : x))); setDraft(dirty && draft ? { ...draft, fontFiles: k.fontFiles } : k); };
  const scene = useMemo(() => setup.scenes.find((s) => s.layers.some((l) => (l.type === 'grid' || l.type === 'person') && l.visible)) ?? setup.scenes[0], [setup.scenes]);
  const shown = draft ?? DEFAULT_BRAND;

  const pick = async (id: string) => {
    const s = await setSetupBrand(setup.id, id || null);
    if (s) onSetup(s);
  };
  const create = async () => {
    const base = current ?? DEFAULT_BRAND;
    const r = await saveBrand({ ...base, id: undefined, isDefault: undefined, fontFiles: [], name: current ? `${current.name} copy` : `${setup.name} brand` });
    if (!r.brand) { setCreateError(r.error ?? 'Could not make the brand.'); return; }
    setCreateError('');
    onBrands([...brands, r.brand]);
    const s = await setSetupBrand(setup.id, r.brand.id!);
    if (s) onSetup(s);
  };
  const save = async () => {
    if (!draft) return;
    setState('saving');
    const r = await saveBrand(draft);
    if (!r.brand) { setState('error'); return; }
    onBrands(brands.map((b) => (b.id === r.brand!.id ? r.brand! : b)));
    setDraft(r.brand); setState('saved');
  };
  const remove = async () => {
    if (!current?.id) return;
    await deleteBrand(current.id);
    onBrands(brands.filter((b) => b.id !== current.id));
    onSetup({ ...setup, brandId: null });
    setConfirmDel(false);
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <link rel="stylesheet" href={ALL_FONTS} />
      <div className="space-y-6">
        <div className="flex flex-wrap items-end gap-2">
          <label className="block min-w-[220px] flex-1 text-[13px] text-[#6B6F76]">Brand for this setup
            <select aria-label="Brand for this setup" value={setup.brandId ?? ''} onChange={(e) => void pick(e.target.value)} className={`${FIELD} mt-1`}>
              <option value="">{brands.some((b) => b.isDefault) ? 'Workspace default kit' : 'Cue default look'}</option>
              {brands.map((b) => <option key={b.id} value={b.id}>{b.name}{b.isDefault ? ' (default)' : ''}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => void create()} className={`flex items-center gap-1.5 rounded-full border-[1.5px] border-black px-3.5 py-2 text-[14px] font-medium hover:bg-black hover:text-white ${FOCUS}`}><Plus size={15} aria-hidden /> New brand</button>
        </div>
        {draft?.pack && <p className="rounded-[14px] bg-[#F6F7F8] p-3 text-[14px] text-[#4A4E55]">Made from a show pack. Change the pack, its palette and its words in <Link href={`/dashboard/setups?setup=${setup.id}&mode=look`} className={`font-medium text-black underline ${FOCUS}`}>Look</Link>.</p>}
        {!draft && <p className="rounded-[14px] bg-[#F5F6F7] p-3 text-[14px] text-[#4A4E55]">{brands.some((b) => b.isDefault)
          ? `This setup follows the workspace default kit, ${brands.find((b) => b.isDefault)?.name}. Pick it above to see or change it.`
          : 'This setup uses Cue’s default look. Make a brand to set your colours, fonts, name tags and webcam frames; any setup can share it.'}</p>}
        {createError && <p role="alert" className="text-[14px] text-[#C42A14]">{createError}</p>}
        {current && <KitStatus brand={current} onMakeDefault={() => void makeDefault()} />}
        {draft && <Editor draft={draft} set={(b) => { setDraft(b); setState('idle'); }} onUploaded={uploaded} />}
        {draft && draft.canEdit !== false && (
          <div className="sticky bottom-0 flex items-center gap-3 border-t border-[#E3E5E8] bg-white py-3" title="Saving updates every setup that uses this brand, live streams included">
            <button type="button" disabled={!dirty || state === 'saving'} onClick={() => void save()} className={BTN_PRIMARY_SM}>{state === 'saving' ? 'Saving…' : 'Save brand'}</button>
            <span role="status">{state === 'saved' && !dirty && <span className="flex items-center gap-1 text-[14px] text-[#4A4E55]"><Check size={15} aria-hidden /> Saved</span>}</span>
            {state === 'error' && <span role="alert" className="text-[14px] text-[#C42A14]">Could not save the brand. Try again.</span>}
            {!confirmDel
              ? <button type="button" onClick={() => setConfirmDel(true)} className={`ml-auto flex items-center gap-1 text-[14px] text-[#6B6F76] hover:text-black ${FOCUS}`}><Trash2 size={15} aria-hidden /> Delete brand</button>
              : <span role="alertdialog" aria-label="Delete this brand?" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setConfirmDel(false); } }} className="ml-auto flex items-center gap-2 text-[14px]">Delete <b>{current?.name}</b>? Setups using it go back to the default look.
                  <button type="button" onClick={() => void remove()} className={`rounded-full bg-[#C42A14] px-3 py-1 font-medium text-white ${FOCUS}`}>Delete</button>
                  <button type="button" autoFocus onClick={() => setConfirmDel(false)} className={`rounded-full border-[1.5px] border-black px-3 py-1 font-medium ${FOCUS}`}>Keep</button>
                </span>}
          </div>
        )}
      </div>
      <div className="lg:sticky lg:top-6 lg:self-start">
        <p className={`${H} mb-2`}>Preview: {scene?.name}</p>
        <div className="overflow-hidden rounded-[14px] shadow-[0_0_0_1px_rgba(0,0,0,0.08)]">
          {scene && <SceneRenderer tiles={sample(3).map((t, i) => ({ ...t, speaking: i === 1 }))} scene={scene} scenes={setup.scenes} mode="edit" asset={assetUrl} brand={shown} />}
        </div>
        <p className="mt-2 text-[13px] text-[#6B6F76]">Colours picked as brand swatches in the scene editor follow this brand. Fixed colours stay as they are.</p>
      </div>
    </div>
  );
}
