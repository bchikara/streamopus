'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { Layer, Scene } from '@/lib/stage/scene';
import { CATALOG_TABS, SOURCE_BY_ID, SOURCE_GROUPS, kindOf, type CatalogTab, type SourceKind } from './sources';

/**
 * Add source, the Streamlabs Desktop window (docs/setups/07): tabs, search,
 * grouped tiles with a hint line, and a detail pane (picture, description,
 * what it supports, name). "Add existing" reuses a source already set up in
 * another scene. Double-click a tile to add it at once.
 */

import { BTN_PRIMARY, FOCUS } from '@/components/tape/ui';
import { rovingKeyDown } from '@/lib/a11y/roving';

export function AddSourceDialog({ open, scenes, currentSceneId, onClose, onAdd, onReuse, filter }: {
  open: boolean; scenes: Scene[]; currentSceneId: string; onClose: () => void;
  onAdd: (kind: SourceKind, name: string) => void; onReuse: (layer: Layer) => void;
  /** Offer only these kinds (the video editor leaves out live-only sources). Without it, every kind is offered. */
  filter?: (kind: SourceKind) => boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<CatalogTab>('all');
  const [picked, setPicked] = useState(() => (filter ? SOURCE_GROUPS.flatMap((g) => g.items).find(filter)?.id ?? 'camera' : 'camera'));
  const [name, setName] = useState('');

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { d.showModal(); setQ(''); setName(''); setTab('all'); }
    if (!open && d.open) d.close();
  }, [open]);

  const groups = useMemo(() => {
    const s = q.trim().toLowerCase();
    return SOURCE_GROUPS
      .filter((g) => !(tab === 'all' && !s ? false : g.title === 'Essentials'))
      .map((g) => ({ ...g, items: g.items.filter((i) => (!filter || filter(i)) && (tab === 'all' || i.tab === tab) && (!s || `${i.label} ${i.hint} ${i.description}`.toLowerCase().includes(s))) }))
      .filter((g) => g.items.length);
  }, [q, tab, filter]);
  const kind = SOURCE_BY_ID[picked];
  const existing = useMemo(() => scenes.filter((s) => s.id !== currentSceneId).flatMap((s) => s.layers.filter((l) => kindOf(l).id === picked).map((l) => ({ l, scene: s.name }))), [scenes, currentSceneId, picked]);
  const add = (k = kind, n = name) => { onAdd(k, n.trim() || k.label); onClose(); };

  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose} aria-label="Add a source"
      className="m-auto h-[min(760px,calc(100vh-48px))] w-[min(1040px,calc(100vw-32px))] overflow-hidden rounded-[20px] border-2 border-black bg-white p-0 text-black shadow-[0_6px_0_0_#000] backdrop:bg-black/30">
      <div className="grid h-full grid-cols-1 grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_320px]">
        {/* Wraps on phones: the five tabs and a 220 px search ran past the dialog and cut "Designs" at 390 px. */}
        <div className="flex flex-wrap items-center gap-1 border-b border-[#E3E5E8] px-4 py-3">
          <div role="tablist" aria-label="Source types" onKeyDown={(e) => rovingKeyDown(e, '[role="tab"]', { activate: true })} className="flex flex-wrap gap-1">
            {CATALOG_TABS.map((t) => <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)} className={`rounded-full px-3 py-1.5 text-[13px] font-medium ${tab === t.id ? 'bg-black text-white' : 'hover:bg-[#F1F2F4]'} ${FOCUS}`}>{t.label}</button>)}
          </div>
          <label className="ml-auto flex w-full items-center sm:w-[220px] gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 focus-within:shadow-[0_0_0_3px_#C7F000] focus-within:outline focus-within:outline-2 focus-within:outline-offset-[3px] focus-within:outline-black">
            <Search size={15} className="text-[#6B6F76]" aria-hidden /><span className="sr-only">Search sources</span>
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="w-full bg-transparent text-[13px] outline-none" />
          </label>
        </div>
        <aside className="row-span-2 hidden flex-col gap-3 overflow-y-auto border-l border-[#E3E5E8] bg-[#FAFAFB] p-5 md:flex">
          <div className="flex justify-end"><button type="button" onClick={onClose} aria-label="Close" className={`grid h-8 w-8 place-items-center rounded-full hover:bg-[#EEF0F2] ${FOCUS}`}><X size={18} aria-hidden /></button></div>
          <div className="grid aspect-video place-items-center rounded-[14px] bg-[#0F1012] text-[#C7F000]"><kind.Icon size={48} strokeWidth={1.4} aria-hidden /></div>
          <div><p className="text-[17px] font-semibold">{kind.label}</p><p className="mt-1 text-[14px] leading-snug text-[#4A4E55]">{kind.description}</p></div>
          <div><p className="text-[12px] font-medium text-[#6B6F76]">Supports</p><ul className="mt-1 list-disc space-y-0.5 pl-5 text-[13px] text-[#2B2E33]">{kind.supports.map((s) => <li key={s}>{s}</li>)}</ul></div>
          <label className="block text-[12px] text-[#6B6F76]">Name
            <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder={kind.label} className="mt-0.5 w-full rounded-[12px] border-[1.5px] border-black bg-white px-3 py-2 text-[14px] text-black outline-none placeholder:text-[#6B6F76] focus-visible:shadow-[0_0_0_3px_#C7F000] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-black" />
          </label>
          <button type="button" onClick={() => add()} className={`${BTN_PRIMARY} w-full`}>Add source</button>
          {existing.length > 0 && (
            <div>
              <p className="mb-1 text-[12px] text-[#6B6F76]">Or add an existing one</p>
              <ul className="space-y-0.5">{existing.map(({ l, scene }) => <li key={l.id}><button type="button" onClick={() => { onReuse(l); onClose(); }} className={`w-full truncate rounded-[8px] px-2 py-1.5 text-left text-[13px] hover:bg-white hover:shadow-[0_0_0_1px_#E3E5E8] ${FOCUS}`}>{l.name} <span className="text-[#6B6F76]">in {scene}</span></button></li>)}</ul>
            </div>
          )}
        </aside>
        <div role="tabpanel" aria-label={CATALOG_TABS.find((t) => t.id === tab)?.label} className="overflow-y-auto p-4">
          {groups.length === 0 && <p role="status" className="text-[14px] text-[#6B6F76]">No source matches “{q}”.</p>}
          {groups.map((g) => (
            <section key={g.title} className="mb-5 last:mb-0">
              <h3 className="mb-2 text-[14px] font-semibold">{g.title}</h3>
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
                {g.items.map((k) => (
                  <button key={`${g.title}-${k.id}`} type="button" aria-pressed={picked === k.id} onClick={() => setPicked(k.id)} onDoubleClick={() => add(k, '')}
                    className={`flex items-start gap-2.5 rounded-[12px] border p-2.5 text-left transition-colors ${picked === k.id ? 'border-black bg-[#F5F6F7]' : 'border-[#E3E5E8] hover:border-[#9AA0A8]'} ${FOCUS}`}>
                    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-[9px] ${picked === k.id ? 'bg-[#C7F000]' : 'bg-[#F1F2F4]'}`}><k.Icon size={16} aria-hidden /></span>
                    <span className="min-w-0"><span className="block truncate text-[13px] font-semibold">{k.label}</span><span className="block truncate text-[12px] text-[#6B6F76]">{k.hint}</span></span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </dialog>
  );
}
