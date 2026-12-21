'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, ChevronDown, Plus, Users } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { useBarCache } from '@/lib/app/barCache';
import { createWorkspace, loadWorkspaces, reloadInto, ROLE_LABEL, switchWorkspace, type WorkspaceSummary } from '@/lib/workspaces/api';
import { FOCUS, INPUT, MENU, MENU_ITEM, BTN_PRIMARY_SM } from '../ui';

/**
 * The workspace switcher next to the wordmark (Linear's and Slack's team
 * menu, Figma's team picker): which workspace the app shows, every one you
 * are in with your role, a way to make a team, and the people page. Switching
 * starts the page over, because every list on it belongs to the workspace.
 * On phones only the workspace's letter shows, to keep the bar on one line,
 * and it stands in for the wordmark top left (Slack's and Linear's phone apps
 * lead with the workspace icon). There it is the lime tile and a chevron with
 * no pill around it: an outlined tile inside an outlined pill read as a
 * doubled chip (owner, 2026-12-21).
 */

const initial = (name: string) => (name.trim()[0] ?? 'W').toUpperCase();

function Badge({ name, className = '' }: { name: string; className?: string }) {
  return <span aria-hidden className={`grid h-6 w-6 shrink-0 place-items-center rounded-[8px] border-[1.5px] border-black bg-[#C7F000] text-[12px] font-bold ${className}`}>{initial(name)}</span>;
}

function useOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', down); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', esc); };
  }, [open, close]);
  return ref;
}

function NewTeam({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true); setProblem(null);
    const r = await createWorkspace(name.trim());
    setBusy(false);
    if (!r.ok) { setProblem(r.message); return; }
    onDone();
    reloadInto('/dashboard/settings?s=team');
  };
  return (
    <form onSubmit={submit} className="space-y-2 px-2 pb-2 pt-1">
      <label className="block text-[13px] font-medium" htmlFor="new-team-name">Team name</label>
      <input id="new-team-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Acme Podcast" className={INPUT} />
      {problem && <p role="status" className="text-[13px] text-black">{problem}</p>}
      <button type="submit" disabled={busy || !name.trim()} className={`${BTN_PRIMARY_SM} w-full`}>{busy ? 'Making it' : 'Make team workspace'}</button>
    </form>
  );
}

function Row({ w, onPick }: { w: WorkspaceSummary; onPick: (w: WorkspaceSummary) => void }) {
  return (
    <button role="menuitemradio" aria-checked={w.current} type="button" onClick={() => onPick(w)} className={MENU_ITEM} data-testid="workspace-option">
      <Badge name={w.name} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{w.name}</span>
        <span className="block text-[12px] text-[#4A4E55]">{w.personal ? 'Personal' : `${w.members} ${w.members === 1 ? 'person' : 'people'}`} · {ROLE_LABEL[w.role]}</span>
      </span>
      {w.current && <Check size={15} aria-hidden />}
    </button>
  );
}

export function WorkspaceSwitcher() {
  const q = useApiData('workspaces', loadWorkspaces);
  const [open, setOpen] = useState(false);
  const [making, setMaking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ref = useOutside(open, () => { setOpen(false); setMaking(false); });
  const list = q.data?.workspaces ?? [];
  const current = list.find((w) => w.current);
  // Until the list loads, the last known name holds the switcher's place (lib/app/barCache.ts).
  const known = useBarCache<{ name: string }>('workspace', q.data ? (current ? { name: current.name } : null) : undefined);
  if (!current) {
    if (!known) return null;
    return (
      <span aria-hidden className="flex max-w-[200px] shrink-0 items-center gap-2 rounded-full border-[1.5px] border-black bg-white py-1 pl-1 pr-2.5 text-[14px] font-medium">
        <Badge name={known.name} />
        <span className="hidden truncate lg:inline">{known.name}</span>
        <ChevronDown size={14} aria-hidden />
      </span>
    );
  }

  const pick = async (w: WorkspaceSummary) => {
    if (w.current) { setOpen(false); return; }
    setProblem(null);
    const r = await switchWorkspace(w.id);
    if (!r.ok) { setProblem(r.message); return; }
    reloadInto();
  };

  return (
    <div ref={ref} className="relative shrink-0">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} data-testid="workspace-switcher"
        aria-label={`Workspace: ${current.name}`} className={`flex max-w-[200px] items-center gap-2 rounded-full border-[1.5px] border-black bg-white py-1 pl-1 pr-2.5 text-[14px] font-medium hover:bg-[#F6F7F8] max-md:min-h-11 max-md:gap-1 max-md:rounded-[12px] max-md:border-0 max-md:bg-transparent max-md:py-0 max-md:pl-0 max-md:pr-1.5 ${FOCUS}`}>
        <Badge name={current.name} className="max-md:h-8 max-md:w-8 max-md:rounded-[10px] max-md:text-[15px]" />
        {/* The name from 1280 px: at 1024 it pushed Setups under Search. */}
        <span className="hidden truncate xl:inline">{current.name}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div role="menu" className={`absolute left-0 top-full z-40 mt-2 w-72 ${MENU}`}>
          <p className="px-3 pb-1 pt-1.5 text-[12px] font-medium uppercase tracking-wide text-[#4A4E55]">Workspaces</p>
          {list.map((w) => <Row key={w.id} w={w} onPick={(x) => void pick(x)} />)}
          {problem && <p role="status" className="px-3 py-1 text-[13px] text-black">{problem}</p>}
          <div className="mt-1 border-t border-[#E3E5E8] pt-1.5">
            <Link role="menuitem" href="/dashboard/settings?s=team" onClick={() => setOpen(false)} className={MENU_ITEM}><Users size={15} /> People in {current.personal ? 'your workspace' : current.name}</Link>
            {making ? <NewTeam onDone={() => setOpen(false)} /> : (
              <button role="menuitem" type="button" onClick={() => setMaking(true)} className={MENU_ITEM}><Plus size={15} /> New team workspace</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
