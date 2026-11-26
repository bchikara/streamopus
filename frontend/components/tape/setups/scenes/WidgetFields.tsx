'use client';

import type { Layer } from '@/lib/stage/scene';
import { FIELD, LABEL, type Edit } from './SourceFields';
import { ColorField } from './ColorField';
import { PLATFORM_LABEL, SOCIAL_PLATFORMS, type SocialPlatform } from '@/lib/stage/handles';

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
        <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={Boolean(p.hour12)} onChange={(e) => set({ hour12: e.target.checked })} /> 12-hour time</label>
        {t('Time zone', 'tz')}
        <Look p={p} set={set} />
      </>
    );
    case 'lowerThird': return <>{t('Name', 'title')}{t('Second line', 'subtitle')}<Look p={p} set={set} /></>;
    case 'social': return <SocialFields p={p} set={set} />;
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
        <p className="text-[12px] text-[#6B6F76]">Runs in a sandbox: it can draw and animate, but can’t reach Cue or your account.</p>
      </>
    );
  }
}
