'use client';

import type { Layer } from '@/lib/stage/scene';
import { FIELD, LABEL, type Edit } from './SourceFields';

/** Settings for the widgets Cue draws itself (countdown, clock, lower third, ticker, goal, custom). */

const toLocal = (ms: number) => { if (!ms) return ''; const d = new Date(ms); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const SMALL = 'rounded-full border border-[#D5D8DC] px-2.5 py-1 text-[12px] font-medium hover:border-black';

function Txt({ label, k, p, preview, commit, area }: { label: string; k: string; p: Layer['props']; preview: Edit; commit: Edit; area?: boolean }) {
  const common = { value: String(p[k] ?? ''), onBlur: () => commit({}), className: `${FIELD} mt-0.5` };
  return (
    <label className={LABEL}>{label}
      {area ? <textarea rows={2} {...common} onChange={(e) => preview({ props: { [k]: e.target.value } })} />
        : <input {...common} onChange={(e) => preview({ props: { [k]: e.target.value } })} onKeyDown={(e) => e.key === 'Enter' && commit({})} />}
    </label>
  );
}

function Look({ p, set, number }: { p: Layer['props']; set: (v: Layer['props']) => void; number?: string }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className={LABEL}>Size<input type="number" step={0.2} min={0.5} max={20} value={Number(p.size)} onChange={(e) => e.target.value && set({ size: Number(e.target.value) })} className={`${FIELD} mt-0.5`} /></label>
      <label className={LABEL}>Text<input type="color" value={String(p.color).slice(0, 7)} onChange={(e) => set({ color: e.target.value })} className="mt-0.5 h-8 w-full rounded-[8px]" /></label>
      <label className={LABEL}>{number ?? 'Accent'}<input type="color" value={String(p.accent).slice(0, 7)} onChange={(e) => set({ accent: e.target.value })} className="mt-0.5 h-8 w-full rounded-[8px]" /></label>
      <label className={LABEL}>Background<input type="color" value={String(p.background).slice(0, 7)} onChange={(e) => set({ background: `${e.target.value}cc` })} className="mt-0.5 h-8 w-full rounded-[8px]" /></label>
      <button type="button" onClick={() => set({ background: '#00000000' })} className="col-span-2 text-left text-[12px] underline">No background</button>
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
        <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={Boolean(p.hour12)} onChange={(e) => set({ hour12: e.target.checked })} /> 12-hour time</label>
        {t('Time zone', 'tz')}
        <Look p={p} set={set} />
      </>
    );
    case 'lowerThird': return <>{t('Name', 'title')}{t('Second line', 'subtitle')}<Look p={p} set={set} /></>;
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
