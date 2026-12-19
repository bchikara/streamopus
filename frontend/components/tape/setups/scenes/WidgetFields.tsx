'use client';

import type { Layer } from '@/lib/stage/scene';
import { FIELD, LABEL, type Edit } from './SourceFields';
import { ColorField } from './ColorField';
import { PLATFORM_LABEL, SOCIAL_PLATFORMS, type SocialPlatform } from '@/lib/stage/handles';
import { CHECKBOX, RADIO } from '@/components/tape/ui';
import { CodeFields, ModelFields } from './LiveSourceFields';

/** Settings for the widgets Cue draws itself (countdown, clock, lower third, ticker, goal, custom). */

const toLocal = (ms: number) => { if (!ms) return ''; const d = new Date(ms); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const SMALL = 'rounded-full border-[1.5px] border-black bg-white px-2.5 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

export function Txt({ label, k, p, preview, commit, area }: { label: string; k: string; p: Layer['props']; preview: Edit; commit: Edit; area?: boolean }) {
  const common = { value: String(p[k] ?? ''), onBlur: () => commit({}), className: `${FIELD} mt-0.5` };
  return (
    <label className={LABEL}>{label}
      {area ? <textarea rows={2} {...common} onChange={(e) => preview({ props: { [k]: e.target.value } })} />
        : <input {...common} onChange={(e) => preview({ props: { [k]: e.target.value } })} onKeyDown={(e) => e.key === 'Enter' && commit({})} />}
    </label>
  );
}

export function Look({ p, set, number }: { p: Layer['props']; set: (v: Layer['props']) => void; number?: string }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className={LABEL}>Size<input type="number" step={0.2} min={0.5} max={20} value={Number(p.size)} onChange={(e) => e.target.value && set({ size: Number(e.target.value) })} className={`${FIELD} mt-0.5`} /></label>
      <div className="col-span-2"><ColorField label="Text" value={String(p.color)} onChange={(v) => set({ color: v })} /></div>
      <div className="col-span-2"><ColorField label={number ?? 'Accent'} value={String(p.accent)} onChange={(v) => set({ accent: v })} /></div>
      <div className="col-span-2"><ColorField label="Background" value={String(p.background)} alpha="cc" onChange={(v) => set({ background: v })} /></div>
      <button type="button" onClick={() => set({ background: '#00000000' })} className="col-span-2 text-left text-[12px] underline">No background</button>
    </div>
  );
}

/** Social handles: the handles live in the brand kit; here, which ones, and one at a time or all in a row. */
function SocialFields({ p, set }: { p: Layer['props']; set: (v: Layer['props']) => void }) {
  const only = String(p.only ?? '').split(',').filter(Boolean) as SocialPlatform[];
  const toggle = (pl: SocialPlatform) => {
    const next = only.length === 0 ? SOCIAL_PLATFORMS.filter((x) => x !== pl) : only.includes(pl) ? only.filter((x) => x !== pl) : [...only, pl];
    set({ only: next.length === SOCIAL_PLATFORMS.length ? '' : next.join(',') });
  };
  return (
    <>
      <p className="text-[12px] leading-snug text-[#6B6F76]">Your handles come from the Brand tab, so every scene shows the same ones.</p>
      <label className={LABEL}>Show
        <select value={p.layout === 'row' ? 'row' : 'cycle'} onChange={(e) => set({ layout: e.target.value })} className={`${FIELD} mt-0.5`}>
          <option value="cycle">One at a time</option><option value="row">All in a row</option>
        </select>
      </label>
      {p.layout !== 'row' && <label className={LABEL}>Seconds each<input type="number" min={2} max={60} value={Number(p.seconds) || 5} onChange={(e) => e.target.value && set({ seconds: Number(e.target.value) })} className={`${FIELD} mt-0.5`} /></label>}
      <fieldset className="flex flex-wrap gap-1.5"><legend className={`${LABEL} mb-1`}>Platforms</legend>
        {SOCIAL_PLATFORMS.map((pl) => {
          const on = only.length === 0 || only.includes(pl);
          return <button key={pl} type="button" aria-pressed={on} onClick={() => toggle(pl)} className={`${SMALL} ${on ? '!bg-black text-white' : ''}`}>{PLATFORM_LABEL[pl]}</button>;
        })}
      </fieldset>
      <Look p={p} set={set} number="Marks" />
    </>
  );
}

/**
 * A show pack's art piece (components/stage/packArt/PackArt.tsx draws it):
 * only what that piece really uses. Figma's inspector always matches the
 * selected type; the pack art used to show the Countdown's and the custom
 * widget's fields (studio leftovers #10).
 */
const ART_PIECES: Record<string, { label: string; note: string; fields: Array<[string, string]> }> = {
  sky: { label: 'Backdrop', note: 'The pack’s backdrop. Its colours follow the Look.', fields: [] },
  frame: { label: 'Camera frame', note: 'A frame drawn around a camera box. Move or resize it with the camera.', fields: [] },
  sign: { label: 'Sign', note: 'A big title in the pack’s style.', fields: [['Title', 'title'], ['Second line', 'subtitle']] },
  bar: { label: 'Live bar', note: 'A strip with the show’s name and your handle. Left empty, the handle is not drawn on air.', fields: [['Title', 'title'], ['Handle', 'text']] },
};

function ArtFields({ p, set, t }: { p: Layer['props']; set: (props: Layer['props']) => void; t: (label: string, k: string) => React.ReactNode }) {
  const piece = String(p.art ?? '').split('.')[1] ?? '';
  const info = ART_PIECES[piece] ?? { label: 'Pack art', note: 'A piece of the show pack’s design. Its colours follow the Look.', fields: [] };
  return (
    <div data-testid="art-fields" className="space-y-2">
      <p className="text-[13px] font-medium">{info.label}</p>
      {info.fields.map(([label, k]) => <div key={k}>{t(label, k)}</div>)}
      {piece === 'sky' && <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" className={CHECKBOX} checked={p.variant === 'night'} onChange={(e) => set({ variant: e.target.checked ? 'night' : 'dusk' })} /> Night sky</label>}
      <p className="text-[12px] text-[#6B6F76]">{info.note} Change the pack, palette or fonts in Look.</p>
    </div>
  );
}

export function WidgetFields({ layer, preview, commit }: { layer: Layer; preview: Edit; commit: Edit }) {
  const p = layer.props;
  const set = (props: Layer['props']) => commit({ props });
  const t = (label: string, k: string, area?: boolean) => <Txt label={label} k={k} p={p} preview={preview} commit={commit} area={area} />;
  switch (String(p.kind)) {
    case 'countdown': return (
      <>
        {t('Title', 'title')}
        <label className={LABEL}>Counts down to<input type="datetime-local" value={toLocal(Number(p.until))} onChange={(e) => e.target.value && set({ until: new Date(e.target.value).getTime() })} className={`${FIELD} mt-0.5`} /></label>
        <div className="flex flex-wrap gap-1.5">{[5, 10, 15, 30].map((m) => <button key={m} type="button" onClick={() => set({ until: Date.now() + m * 60_000 })} className={SMALL}>{m} min from now</button>)}</div>
        {t('When it ends, show', 'text')}
        <Look p={p} set={set} number="Numbers" />
      </>
    );
    case 'clock': return (
      <>
        <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" className={CHECKBOX} checked={Boolean(p.hour12)} onChange={(e) => set({ hour12: e.target.checked })} /> 12-hour time</label>
        {t('Time zone', 'tz')}
        <Look p={p} set={set} />
      </>
    );
    case 'timer': return (
      <>
        {t('Title', 'title')}
        <fieldset className="space-y-1"><legend className={LABEL}>Counts up from</legend>
          {([['live', 'When the show went live'], ['take', 'When the take started (holds while paused)']] as const).map(([v, label]) => (
            <label key={v} className="flex items-center gap-2 text-[13px]"><input type="radio" name={`timer-from-${layer.id}`} checked={(p.from === 'take' ? 'take' : 'live') === v} onChange={() => set({ from: v })} className={RADIO} /> {label}</label>
          ))}
        </fieldset>
        <p className="text-[12px] text-[#6B6F76]">Shows 00:00 until then. The studio and the stream read the same clock.</p>
        <Look p={p} set={set} number="Numbers" />
      </>
    );
    case 'lowerThird': return <>{t('Name', 'title')}{t('Second line', 'subtitle')}<Look p={p} set={set} /></>;
    case 'social': return <SocialFields p={p} set={set} />;
    case 'art': return <ArtFields p={p} set={set} t={t} />;
    case 'code': return <CodeFields p={p} preview={preview} commit={commit} />;
    case 'model': return <ModelFields p={p} set={set} />;
    case 'whiteboard': return <p className="text-[12px] text-[#6B6F76]">Shows the studio whiteboard’s current page. Draw on it from Whiteboard in the studio.</p>;
    case 'ticker': return (
      <>
        {t('Message', 'text', true)}
        <label className={LABEL}>Seconds per pass<input type="number" min={5} max={200} value={Number(p.speed)} onChange={(e) => e.target.value && set({ speed: Number(e.target.value) })} className={`${FIELD} mt-0.5`} /></label>
        <Look p={p} set={set} />
      </>
    );
    case 'goal': return (
      <>
        {t('Title', 'title')}
        <div className="grid grid-cols-2 gap-2">
          <label className={LABEL}>Now<input type="number" value={Number(p.current)} onChange={(e) => set({ current: Number(e.target.value) })} className={`${FIELD} mt-0.5`} /></label>
          <label className={LABEL}>Target<input type="number" min={1} value={Number(p.target)} onChange={(e) => set({ target: Math.max(1, Number(e.target.value)) })} className={`${FIELD} mt-0.5`} /></label>
        </div>
        <div className="flex flex-wrap gap-1.5">{[1, 5, 10, 50].map((n) => <button key={n} type="button" onClick={() => set({ current: Number(p.current) + n })} className={SMALL}>+{n}</button>)}</div>
        <Look p={p} set={set} number="Bar" />
      </>
    );
    default: return (
      <>
        <label className={LABEL}>HTML, CSS and JavaScript<textarea rows={10} spellCheck={false} value={String(p.html)} onChange={(e) => preview({ props: { html: e.target.value } })} onBlur={() => commit({})} className={`${FIELD} mt-0.5 font-mono text-[12px]`} /></label>
        <p className="text-[12px] text-[#6B6F76]">Runs in a sandbox on its own site: it can draw and animate, but can’t reach Cue, your account or the internet. Put images and fonts in as data: links; outside files and scripts don’t load. A widget that freezes is taken off the stream.</p>
      </>
    );
  }
}
