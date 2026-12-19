'use client';

import { useState } from 'react';
import type { Layer } from '@/lib/stage/scene';
import { ALERT_KINDS, ALERT_KIND_LABEL, ALERT_MS, alertTemplate, type AlertKind } from '@/lib/stage/alerts';
import { CHECK, FIELD, FilePick, LABEL, type Edit } from './SourceFields';
import { ColorField } from './ColorField';
import { SOUND_ACCEPT } from './MediaFields';
import { Txt } from './WidgetFields';
import { CHECKBOX } from '@/components/tape/ui';

/**
 * Settings of an Alerts layer, laid out like Streamlabs' Alert Box: pick a
 * kind, then its message, colour, time on screen and sound; the look and
 * Read aloud apply to every kind. Read aloud is off by default.
 */

const KIND_HINT: Record<AlertKind, string> = {
  follow: '{name}',
  subscribe: '{name}, {amount} for months',
  tip: '{name}, {amount}, {message} for their note',
  raid: '{name}, {amount} for viewers',
  command: '{name}, {message} for the command',
};

function KindFields({ kind, layer, preview, commit }: { kind: AlertKind; layer: Layer; preview: Edit; commit: Edit }) {
  const p = layer.props;
  const tpl = alertTemplate(p, kind);
  const set = (props: Layer['props']) => commit({ props });
  return (
    <>
      <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={tpl.on} onChange={(e) => set({ [`${kind}On`]: e.target.checked })} />Show {ALERT_KIND_LABEL[kind].toLowerCase()} alerts</label>
      <Txt label="Message" k={`${kind}Text`} p={p} preview={preview} commit={commit} />
      <p className="text-[12px] leading-snug text-[#6B6F76]">Use {KIND_HINT[kind]}.</p>
      <ColorField label="Colour" value={tpl.color} onChange={(v) => set({ [`${kind}Color`]: v })} />
      <label className={LABEL}>Seconds on screen
        <input type="number" min={ALERT_MS.min / 1000} max={ALERT_MS.max / 1000} value={tpl.ms / 1000} onChange={(e) => e.target.value && set({ [`${kind}Ms`]: Math.round(Number(e.target.value) * 1000) })} className={`${FIELD} mt-0.5`} />
      </label>
      <div className="space-y-1">
        <p className={LABEL}>Sound {tpl.sound ? '' : '(none)'}</p>
        <FilePick want="sound" accept={SOUND_ACCEPT} label={tpl.sound ? 'Replace sound' : 'Choose a sound'} onFiles={([u]) => set({ [`${kind}Sound`]: u })} />
        {tpl.sound && <button type="button" onClick={() => set({ [`${kind}Sound`]: '' })} className="text-left text-[12px] underline">No sound</button>}
      </div>
    </>
  );
}

export function AlertFields({ layer, preview, commit }: { layer: Layer; preview: Edit; commit: Edit }) {
  const [kind, setKind] = useState<AlertKind>('follow');
  const p = layer.props;
  const set = (props: Layer['props']) => commit({ props });
  return (
    <>
      <div role="radiogroup" aria-label="Alert kind" className="flex flex-wrap gap-1">
        {ALERT_KINDS.map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
            className={`rounded-full border-[1.5px] border-black px-2.5 py-1 text-[12px] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black ${kind === k ? 'bg-black text-white' : 'bg-white hover:bg-[#F6F7F8]'}`}>
            {ALERT_KIND_LABEL[k]}
          </button>
        ))}
      </div>
      <KindFields key={kind} kind={kind} layer={layer} preview={preview} commit={commit} />
      <hr className="border-[#E3E5E8]" />
      <label className={LABEL}>Size<input type="number" step={0.2} min={0.5} max={20} value={Number(p.size) || 3} onChange={(e) => e.target.value && set({ size: Number(e.target.value) })} className={`${FIELD} mt-0.5`} /></label>
      <ColorField label="Text" value={String(p.textColor ?? '#ffffff')} onChange={(v) => set({ textColor: v })} />
      <ColorField label="Background" value={String(p.background ?? '#0A0A0Aee')} alpha="ee" onChange={(v) => set({ background: v })} />
      <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={p.readAloud === true} onChange={(e) => set({ readAloud: e.target.checked })} />Read alerts aloud</label>
      <p className="text-[12px] leading-snug text-[#6B6F76]">Speaks each alert and the viewer&apos;s note on the stream with Cue&apos;s voice. Rude words and links are never read; long notes are cut short.</p>
    </>
  );
}
