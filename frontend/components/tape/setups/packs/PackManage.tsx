'use client';

import { useEffect, useState } from 'react';
import { Download, Loader2, Trash2 } from 'lucide-react';
import { clearTakedown, exportImported, listTakedowns, removeImported, setPackOn, type ImportedPack, type PackRights, type Takedown } from '@/lib/packs/imported';
import { saveFile } from '@/lib/packs/lookFile';
import { BTN_DANGER_SM, BTN_SECONDARY, FOCUS, LIST_CARD } from '../../ui';

/**
 * Managing an imported pack from its card in the "Yours" row
 * (docs/THEME_PACKS.md 7.5 and 10.2). Pattern: Chrome's extensions page (each
 * card ends in a row with Remove and an on/off switch, so the controls sit on
 * the thing they act on, not in a separate admin screen) with GitHub's
 * in-place destructive confirm (Remove turns into "Remove [name]? Keep /
 * Remove", never a blocking modal). Turning a pack off is a workspace
 * takedown, so only owners and admins see the switch, and the takedowns that
 * outlive a removed pack are listed under the row with Clear (GitHub's
 * blocked users list). The server decides every right again.
 */

type Packs = (next: ImportedPack[]) => void;

const SWITCH = `flex min-h-9 items-center gap-2 rounded-full px-1 text-[13px] font-medium disabled:opacity-50 ${FOCUS}`;

function OnSwitch({ pack, onPacks, onError }: { pack: ImportedPack; onPacks: Packs; onError: (m: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  const on = pack.status === 'active';
  const flip = async () => {
    setBusy(true); onError(null);
    const r = await setPackOn(pack.id, !on);
    setBusy(false);
    if ('packs' in r) onPacks(r.packs); else onError(r.error);
  };
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={`${pack.name} on for this workspace`} disabled={busy} onClick={() => void flip()} className={SWITCH}>
      <span className={`relative h-6 w-10 shrink-0 rounded-full border-2 border-black transition-colors ${on ? 'bg-[#C7F000]' : 'bg-[#E3E5E8]'}`}>
        <span className={`absolute top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border-2 border-black bg-white transition-[left] ${on ? 'left-[17px]' : 'left-[1px]'}`} />
      </span>
      {on ? 'On' : 'Off'}
    </button>
  );
}

/** The card's footer: Export, Remove (in-place confirm) and, for owners and admins, the on/off switch. */
export function PackActions({ pack, can, onPacks }: { pack: ImportedPack; can: PackRights; onPacks: Packs }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState<'export' | 'remove' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const exportPack = async () => {
    setBusy('export'); setError(null); setNote(null);
    const r = await exportImported(pack.id);
    setBusy(null);
    if ('error' in r) { setError(r.error); return; }
    saveFile(r.blob, r.name);
    setNote(`Saved ${r.name}`);
  };
  const remove = async () => {
    setBusy('remove'); setError(null);
    const r = await removeImported(pack.id);
    setBusy(null); setAsk(false);
    if ('packs' in r) onPacks(r.packs); else setError(r.error);
  };
  const off = pack.status === 'disabled';
  if (!can.edit && !can.manage && !pack.removable) return null;
  return (
    <div className="mt-2 space-y-1.5 px-1.5 pb-1">
      {ask ? (
        <div role="alertdialog" aria-label={`Remove ${pack.name}?`} onKeyDown={(e) => { if (e.key === 'Escape') setAsk(false); }} className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="mr-auto">Remove {pack.name}? Setups using it show a plain background.</span>
          <button type="button" autoFocus onClick={() => setAsk(false)} className={BTN_SECONDARY}>Keep</button>
          <button type="button" disabled={busy === 'remove'} onClick={() => void remove()} className={BTN_DANGER_SM}>{busy === 'remove' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}Remove</button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {can.edit && !off && <button type="button" disabled={busy !== null} onClick={() => void exportPack()} className={BTN_SECONDARY}>{busy === 'export' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Download size={14} aria-hidden />}Export</button>}
          {pack.removable && <button type="button" onClick={() => setAsk(true)} className={BTN_SECONDARY}><Trash2 size={14} aria-hidden />Remove</button>}
          {can.manage && <span className="ml-auto"><OnSwitch pack={pack} onPacks={onPacks} onError={setError} /></span>}
        </div>
      )}
      <p role="status" aria-live="polite" className="min-h-0 text-[12px] text-[#4A4E55]">{note}</p>
      {error && <p role="alert" className="text-[13px] text-[#C42A14]">{error}</p>}
    </div>
  );
}

/** Owners and admins: takedowns that outlive their pack (a removed pack stays refused at import until cleared). */
export function Takedowns({ packs, refreshKey }: { packs: ImportedPack[]; refreshKey: number }) {
  const [rows, setRows] = useState<Takedown[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { void listTakedowns().then(setRows); }, [refreshKey]);
  // A pack still in the row is managed with its own switch; only removed ones are listed here.
  const gone = rows.filter((t) => !packs.some((p) => p.slug === t.slug));
  if (!gone.length) return null;
  const clear = async (id: string) => {
    setBusy(id);
    if (await clearTakedown(id)) setRows((r) => r.filter((x) => x.id !== id));
    setBusy(null);
  };
  return (
    <section aria-label="Turned off in this workspace" className="mt-4 space-y-2">
      <h4 className="text-[13px] font-semibold text-[#4A4E55]">Turned off in this workspace</h4>
      <ul className={LIST_CARD}>
        {gone.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[14px]">
            <span className="min-w-0 flex-1"><b>{t.name || t.slug}</b> <span className="text-[#4A4E55]">was turned off and removed. Importing it again is refused until you clear this.</span></span>
            <button type="button" disabled={busy === t.id} onClick={() => void clear(t.id)} className={BTN_SECONDARY}>{busy === t.id ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}Clear</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
