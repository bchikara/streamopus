'use client';

import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useStageState } from '@/lib/studio/stageStore';
import { SHOW_PACKS, packBrand } from '@/lib/packs';
import { readLook } from '@/lib/packs/look';
import type { ShowPack } from '@/lib/packs/types';
import { sessionLook } from '@/components/tape/setups/lookApi';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS } from '@/components/tape/ui';
import { Card } from './ShowCards';

/**
 * The Show panel's Look card (docs/THEME_PACKS.md 4.2 and 7.4): the on-air
 * setup's palettes and packs. Pattern: Figma's variable modes for palettes
 * (one press recolours everything, no confirm) and a vMix/OBS stinger for a
 * pack switch (the swap happens under the transition). A pack switch on air
 * asks once, inline (Linear's in-place confirm, never a blocking modal);
 * off air it applies at once. It goes through the server and the stage
 * state like a scene switch, so every producer, the studio program and the
 * stream page see the same thing. Host and producers only (the Show panel).
 */

const CHIP_BTN = `flex min-h-11 items-center gap-1.5 rounded-full border-[1.5px] border-black px-3 py-1.5 text-[14px] font-medium aria-checked:bg-black aria-checked:text-white disabled:opacity-60 ${FOCUS}`;

function Dots({ colors }: { colors: string[] }) {
  return <span aria-hidden className="flex">{colors.map((x, i) => <span key={`${x}${i}`} className="-ml-1 h-3.5 w-3.5 rounded-full ring-2 ring-white first:ml-0" style={{ background: x }} />)}</span>;
}

export function LookCard() {
  const state = useStageState();
  const live = state?.scene ?? null;
  const scenes = useMemo(() => live?.scenes ?? [], [live?.scenes]);
  const brand = live?.brand ?? null;
  const info = useMemo(() => readLook(scenes, brand), [scenes, brand]);
  const [busy, setBusy] = useState<string | null>(null);
  const [ask, setAsk] = useState<ShowPack | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!state || !live) return null;
  const sessionId = state.sessionId;

  const palette = async (id: string) => {
    if (!info.pack) return;
    setBusy(`palette:${id}`); setError(null);
    const r = await sessionLook(sessionId, { mode: 'tune', packId: info.pack.id, version: info.pack.version, palette: id });
    setBusy(null);
    if (!r.setup) setError(r.error ?? 'Could not change the colours.');
  };
  const switchTo = async (pack: ShowPack, confirm: boolean) => {
    setBusy(`pack:${pack.id}`); setError(null);
    // Only the choice goes to the server, which builds the scenes from Cue's own pack.
    const r = await sessionLook(sessionId, { mode: 'change', packId: pack.id, version: pack.version, palette: pack.palettes[0]?.id }, confirm);
    setBusy(null);
    if (r.needsConfirm) { setAsk(pack); return; }
    setAsk(null);
    if (!r.setup) setError(r.error ?? 'Could not switch the pack.');
  };

  return (
    <Card title="Look" status={info.pack ? <span className="text-[13px] text-[#4A4E55]">{info.pack.name}</span> : undefined}>
      {info.pack && (
        <div role="radiogroup" aria-label="Palette" className="flex flex-wrap gap-1.5">
          {info.pack.palettes.map((p) => {
            const c = packBrand(info.pack!, { palette: p.id }).colors;
            return (
              <button key={p.id} type="button" role="radio" aria-checked={info.palette === p.id} disabled={!!busy} onClick={() => void palette(p.id)} className={CHIP_BTN}>
                {busy === `palette:${p.id}` ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Dots colors={[c.accent, c.primary, c.background]} />}{p.name}
              </button>
            );
          })}
        </div>
      )}
      <div>
        <p className="mb-1.5 text-[13px] font-semibold text-[#4A4E55]">{info.pack ? 'Switch every scene to' : 'Restyle with a show pack'}</p>
        <div className="flex flex-wrap gap-1.5">
          {SHOW_PACKS.filter((p) => p.id !== info.pack?.id).map((p) => (
            <button key={p.id} type="button" disabled={!!busy} onClick={() => void switchTo(p, false)} className={CHIP_BTN}>
              {busy === `pack:${p.id}` ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Dots colors={[p.brand.colors.accent, p.brand.colors.background]} />}{p.name}
            </button>
          ))}
          {SHOW_PACKS.every((p) => p.id === info.pack?.id) && <p className="text-[13px] text-[#6B6F76]">No other packs yet.</p>}
        </div>
      </div>
      {ask && (
        <div role="alertdialog" aria-label={`Switch to ${ask.name} on air?`} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setAsk(null); } }} className="space-y-2 rounded-[14px] border-2 border-black p-3">
          <p className="text-[14px]">Switch every scene to <b>{ask.name}</b> now? Viewers see the change, covered by its stinger.</p>
          <div className="flex justify-end gap-2">
            <button type="button" autoFocus onClick={() => setAsk(null)} className={BTN_SECONDARY}>Keep</button>
            <button type="button" disabled={!!busy} onClick={() => void switchTo(ask, true)} className={BTN_PRIMARY_SM}>Switch now</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-[13px] text-[#C42A14]">{error}</p>}
      <p className="text-[12px] text-[#4A4E55]">Changes the setup&apos;s look for this show and the next. Your own layers stay.</p>
    </Card>
  );
}
