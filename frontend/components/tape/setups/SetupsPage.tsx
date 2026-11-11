'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { SceneEditor } from './scenes/SceneEditor';
import { Plus } from 'lucide-react';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { PlatformMark } from './PlatformMark';
import { SetupEditor } from './SetupEditor';
import { deleteSetup, listSetups, makeDefault, saveSetup, toDraft, type Setup, type SetupDraft } from './api';

/**
 * Setups: reusable go-live kits, the way OBS keeps profiles (research:
 * docs/APP_STRUCTURE_RESEARCH.md, streamers asked for saved setups more than
 * any page). Your setups on the left, the chosen one open on the right.
 * Going live in the studio picks a setup instead of retyping stream keys.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const BLANK: SetupDraft = { name: '', quality: '1080p', destinations: [{ platform: 'youtube', label: '', rtmpUrl: 'rtmp://a.rtmp.youtube.com/live2', streamKey: '' }] };

function used(iso: string | null): string {
  if (!iso) return 'Not used yet';
  return `Last used ${new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
}

type Mode = 'scenes' | 'destinations';

export function SetupsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(params.get('mode') === 'destinations' ? 'destinations' : 'scenes');
  const [setups, setSetups] = useState<Setup[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(async (pick?: string) => {
    const list = await listSetups();
    if (!list) { setFailed(true); return; }
    setSetups(list);
    const fromUrl = params.get('setup');
    setSelected((cur) => pick ?? (cur && (cur === 'new' || list.some((s) => s.id === cur)) ? cur : fromUrl && list.some((s) => s.id === fromUrl) ? fromUrl : list[0]?.id ?? 'new'));
  }, [params]);
  useEffect(() => { void load(); }, [load]);

  const current = setups?.find((s) => s.id === selected) ?? null;
  const go = (m: Mode, id = selected) => {
    setMode(m);
    if (id && id !== 'new') router.replace(`/dashboard/setups?setup=${id}&mode=${m}`, { scroll: false });
  };
  const save = async (d: SetupDraft) => {
    setSaving(true); setError(null);
    const r = await saveSetup(d);
    setSaving(false);
    if (r.error) { setError(r.error); return; }
    await load(r.setup?.id);
  };
  const remove = async () => {
    if (!current) return;
    await deleteSetup(current.id);
    setConfirmDelete(false);
    setSelected(null);
    await load();
  };

  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="setups" />
      <main className="mx-auto max-w-[1240px] px-5 pb-20 pt-8 sm:px-8 sm:pt-12">
        <h1 className="font-tape-display text-[clamp(2.2rem,4.4vw,3.6rem)] font-medium leading-[1] tracking-[-0.03em]">Setups</h1>
        <p className="mt-2 max-w-[60ch] text-[16px] text-[#4A4E55]">Save where your show goes once. When you go live, pick a setup and every destination starts together.</p>

        {failed && <p role="alert" className="mt-8 rounded-[16px] bg-[#FFF1EE] p-4 text-[15px] text-[#C42A14]">Your setups didn’t load. Reload the page to try again.</p>}
        {!setups && !failed && <div className="mt-10 h-[360px] animate-pulse rounded-[24px] bg-[#F6F7F8]" aria-busy="true" aria-label="Loading your setups" />}
        {setups && current && (
          <div className="mt-8 flex flex-wrap items-center gap-3 border-b border-[#E3E5E8]">
            <label className="sr-only" htmlFor="setup-pick">Setup</label>
            <select id="setup-pick" value={current.id} onChange={(e) => { setSelected(e.target.value); go(mode, e.target.value); }} className="mb-2 rounded-full border border-[#C9CDD2] bg-white px-3 py-2 text-[15px] font-medium">
              {setups.map((s) => <option key={s.id} value={s.id}>{s.name}{s.isDefault ? ' (default)' : ''}</option>)}
            </select>
            <div role="tablist" aria-label="Setup" className="flex gap-1">
              {(['scenes', 'destinations'] as const).map((m) => (
                <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => go(m)} className={`-mb-px border-b-2 px-3 py-2.5 text-[15px] font-medium ${mode === m ? 'border-black' : 'border-transparent text-[#6B6F76] hover:text-black'} ${FOCUS}`}>{m === 'scenes' ? 'Scenes' : 'Destinations'}</button>
              ))}
            </div>
            <button type="button" onClick={() => { setSelected('new'); setMode('destinations'); }} className={`mb-2 ml-auto flex items-center gap-1.5 rounded-full border-[1.5px] border-dashed border-[#9AA0A8] px-3 py-1.5 text-[14px] font-medium hover:border-black ${FOCUS}`}><Plus size={15} /> New setup</button>
          </div>
        )}
        {setups && current && mode === 'scenes' && (
          <div className="mt-6"><SceneEditor key={current.id} setupId={current.id} initial={current.scenes} /></div>
        )}
        {setups && !(current && mode === 'scenes') && (
          <div className="mt-10 grid gap-8 lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-12">
            <nav aria-label="Your setups">
              <ul className="space-y-1">
                {setups.map((s) => (
                  <li key={s.id}>
                    <button type="button" aria-current={selected === s.id || undefined} onClick={() => { setSelected(s.id); setError(null); setConfirmDelete(false); }} className={`w-full rounded-[14px] p-3 text-left ${selected === s.id ? 'bg-[#F5F6F7] ring-1 ring-black' : 'hover:bg-[#F5F6F7]'} ${FOCUS}`}>
                      <span className="flex items-center justify-between gap-2"><span className="truncate text-[16px] font-medium">{s.name}</span>{s.isDefault && <span className="rounded-full bg-[#C7F000] px-2 py-0.5 text-[12px] font-medium">Default</span>}</span>
                      <span className="mt-2 flex items-center gap-1.5">{s.destinations.map((d) => <PlatformMark key={d.id} platform={d.platform} className="h-6 w-6" />)}<span className="ml-1 text-[13px] text-[#6B6F76]">{s.quality} · {used(s.lastUsedAt)}</span></span>
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" onClick={() => { setSelected('new'); setError(null); }} className={`mt-3 flex w-full items-center justify-center gap-1.5 rounded-[14px] border-[1.5px] border-dashed border-[#9AA0A8] p-3 text-[15px] font-medium hover:border-black ${FOCUS}`}><Plus size={16} /> New setup</button>
            </nav>
            <section aria-label={current ? `Edit ${current.name}` : 'New setup'}>
              {setups.length === 0 && selected === 'new' && <p className="mb-6 rounded-[16px] border border-[#E3E5E8] p-4 text-[15px] text-[#4A4E55]">No setups yet. Make your first one: name it, add where it goes, paste the stream key.</p>}
              {confirmDelete && current && (
                <div role="alertdialog" aria-label="Delete setup" className="mb-6 flex flex-wrap items-center gap-3 rounded-[16px] border-2 border-black p-4">
                  <p className="text-[15px]">Delete <b>{current.name}</b>? Its saved stream keys go with it.</p>
                  <button type="button" onClick={() => void remove()} className={`ml-auto rounded-full bg-[#C42A14] px-4 py-2 text-[14px] font-medium text-white ${FOCUS}`}>Delete</button>
                  <button type="button" onClick={() => setConfirmDelete(false)} className={`rounded-full border-[1.5px] border-black px-4 py-2 text-[14px] font-medium ${FOCUS}`}>Keep it</button>
                </div>
              )}
              <SetupEditor
                key={selected ?? 'none'}
                initial={current ? toDraft(current) : BLANK}
                isDefault={Boolean(current?.isDefault)}
                saving={saving}
                error={error}
                onSave={(d) => void save(d)}
                onDelete={current ? () => setConfirmDelete(true) : undefined}
                onMakeDefault={current ? () => void makeDefault(current.id).then(() => load(current.id)) : undefined}
              />
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
