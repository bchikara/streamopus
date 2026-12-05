'use client';

import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useStageState } from '@/lib/studio/stageStore';
import { SHOW_PACKS, packBrand } from '@/lib/packs';
import { readLook } from '@/lib/packs/look';
import { sessionEntries } from '@/lib/packs/built';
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

/**
 * A tiny picture of a pack before switching (Streamlabs' theme library and
 * StreamYard's brand list show thumbnails): its background with a lower-third
 * bar in its accent and a name line in its heading font and text colour.
 */
function Swatch({ pack }: { pack: ShowPack }) {
  const c = pack.brand.colors;
  return (
    <span aria-hidden className="relative block h-7 w-12 shrink-0 overflow-hidden rounded-[6px] ring-1 ring-black/20" style={{ background: c.background }}>
      <span className="absolute bottom-1 left-1 right-3 h-2 rounded-[2px]" style={{ background: c.accent }} />
      <span className="absolute left-1 top-0.5 text-[9px] font-bold leading-none" style={{ color: c.text, fontFamily: pack.brand.fonts.heading }}>Aa</span>
      <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full" style={{ background: c.primary }} />
    </span>
  );
}

function Dots({ colors }: { colors: string[] }) {
  return <span aria-hidden className="flex">{colors.map((x, i) => <span key={`${x}${i}`} className="-ml-1 h-3.5 w-3.5 rounded-full ring-2 ring-white first:ml-0" style={{ background: x }} />)}</span>;
}

function PackChips({ label, packs, busy, onPick }: { label: string; packs: ShowPack[]; busy: string | null; onPick: (p: ShowPack) => void }) {
  if (!packs.length) return null;
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {packs.map((p) => (
        <button key={p.id} type="button" disabled={!!busy} onClick={() => onPick(p)} className={CHIP_BTN} data-pack-chip={p.id}>
          {busy === `pack:${p.id}` ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Swatch pack={p} />}{p.name}
        </button>
      ))}
    </div>
  );
}

/** `tick` changes when the session's own packs are loaded (ShowPanel's useSessionPacks), so the look and chips re-read them. */
export function LookCard({ tick = 0 }: { tick?: number }) {
  const state = useStageState();
  const live = state?.scene ?? null;
  const scenes = useMemo(() => live?.scenes ?? [], [live?.scenes]);
  const brand = live?.brand ?? null;
  const info = useMemo(() => readLook(scenes, brand), [scenes, brand, tick]); // eslint-disable-line react-hooks/exhaustive-deps -- tick re-reads the pack registry
  // The workspace's own packs (made in the builder or imported), the setup workspace's, beside Cue's six (Google Slides' "Imported themes").
  const yours = useMemo(() => sessionEntries().filter((e) => e.status === 'active').map((e) => e.pack), [tick]); // eslint-disable-line react-hooks/exhaustive-deps -- tick re-reads the pack registry
  const [busy, setBusy] = useState<string | null>(null);
  const [ask, setAsk] = useState<ShowPack | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!state || !live) return null;
  const sessionId = state.sessionId;
  const current = info.pack?.id ?? info.packId;
  const others = yours.filter((p) => p.id !== current);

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
      {info.pack && info.pack.palettes.length > 0 && (
        <div role="radiogroup" aria-label="Palette" className="flex flex-wrap gap-1.5">
          {info.pack.palettes.map((p) => {
            const c = packBrand(info.pack!, { palette: p.id }).colors;
            return (
              <button key={p.id} type="button" role="radio" aria-checked={info.palette === p.id} disabled={!!busy} onClick={() => void palette(p.id)} className={CHIP_BTN}>
                {busy === `palette:${p.id}` ? <Loader2 size={14} className="animate-spin" aria-hidden /> : info.pack!.imported ? null : <Dots colors={[c.accent, c.primary, c.background]} />}{p.name}
              </button>
            );
          })}
        </div>
      )}
      <div>
        <p className="mb-1.5 text-[13px] font-semibold text-[#4A4E55]">{info.pack ? 'Switch every scene to' : 'Restyle with a show pack'}</p>
        <div className="space-y-2">
          <PackChips label="Cue's packs" packs={SHOW_PACKS.filter((p) => p.id !== current)} busy={busy} onPick={(p) => void switchTo(p, false)} />
          {others.length > 0 && <p className="text-[12px] font-semibold text-[#4A4E55]">Yours</p>}
          <PackChips label="Your packs" packs={others} busy={busy} onPick={(p) => void switchTo(p, false)} />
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
