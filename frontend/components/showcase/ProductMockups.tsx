'use client';

/**
 * Stylized, on-theme product-UI mockups (Linear-style — clean vector UI, not
 * cartoons, not screenshots). Each accepts a small palette so the Paper and
 * White landing variants render the same mockups in their own theme.
 */

export interface MockTheme {
  surface: string;   // mockup window background
  panel: string;     // inner tiles/panels
  border: string;    // hairline borders
  text: string;      // primary text on mockup
  subtext: string;   // muted text
  accent: string;    // single accent
  live: string;      // live/record red
}

const dot = (c: string) => (
  <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: c }} />
);

function Chrome({ t, title, children }: { t: MockTheme; title: string; children: React.ReactNode }) {
  return (
    <div
      className="overflow-hidden rounded-2xl border shadow-[0_40px_90px_-50px_rgba(0,0,0,0.5)]"
      style={{ background: t.surface, borderColor: t.border }}
    >
      {/* window bar */}
      <div className="flex items-center gap-2 border-b px-4 py-3" style={{ borderColor: t.border }}>
        <span className="flex gap-1.5">
          {dot('#FF5F57')}{dot('#FEBC2E')}{dot('#28C840')}
        </span>
        <span className="ml-2 font-sans text-xs font-medium" style={{ color: t.subtext }}>{title}</span>
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

/** STUDIO — multi-participant recording grid with levels + REC. */
export function StudioMock({ t }: { t: MockTheme }) {
  return (
    <Chrome t={t} title="Cue Studio — Recording">
      <div className="grid grid-cols-2 gap-2.5">
        {['Host', 'Guest', 'Guest', 'Screen'].map((label, i) => (
          <div key={i} className="relative aspect-video overflow-hidden rounded-lg border" style={{ background: t.panel, borderColor: t.border }}>
            {/* avatar blob */}
            <div className="absolute left-1/2 top-[42%] h-9 w-9 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ background: t.accent, opacity: 0.85 }} />
            <span className="absolute bottom-1.5 left-2 font-sans text-[10px] font-medium" style={{ color: t.text }}>{label}</span>
            {i === 0 && (
              <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-sans text-[9px] font-bold" style={{ background: `${t.live}22`, color: t.live }}>
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: t.live }} /> REC
              </span>
            )}
          </div>
        ))}
      </div>
      {/* control strip */}
      <div className="mt-3 flex items-center justify-between rounded-lg border px-3 py-2" style={{ borderColor: t.border }}>
        <div className="flex items-end gap-[2px] h-4">
          {[5, 9, 14, 8, 12, 6, 11, 7].map((h, i) => (
            <span key={i} className="w-[3px] rounded-sm" style={{ height: h, background: t.accent }} />
          ))}
        </div>
        <span className="font-sans text-[10px] font-medium" style={{ color: t.subtext }}>4K · 48kHz · 00:12:04</span>
        <span className="rounded-md px-2.5 py-1 font-sans text-[10px] font-bold text-white" style={{ background: t.live }}>Stop</span>
      </div>
    </Chrome>
  );
}

/** LIVE — stream preview with destinations + viewers. */
export function LiveMock({ t }: { t: MockTheme }) {
  return (
    <Chrome t={t} title="Cue — Live">
      <div className="relative aspect-video overflow-hidden rounded-lg border" style={{ background: t.panel, borderColor: t.border }}>
        <div className="absolute left-1/2 top-1/2 h-12 w-12 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ background: t.accent, opacity: 0.85 }} />
        <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-sans text-[10px] font-bold text-white" style={{ background: t.live }}>
          <span className="h-1.5 w-1.5 rounded-full bg-white" /> LIVE
        </span>
        <span className="absolute right-2 top-2 rounded-full px-2 py-0.5 font-sans text-[10px] font-medium" style={{ background: '#00000055', color: '#fff' }}>● 1,284</span>
      </div>
      <div className="mt-3 flex items-center gap-2">
        {['YouTube', 'Twitch', 'X', 'LinkedIn'].map((d) => (
          <span key={d} className="rounded-md border px-2 py-1 font-sans text-[10px] font-medium" style={{ borderColor: t.border, color: t.subtext }}>{d}</span>
        ))}
        <span className="ml-auto font-sans text-[10px] font-medium" style={{ color: t.accent }}>streaming to 4 →</span>
      </div>
    </Chrome>
  );
}

/** EDITOR — transcript + timeline. */
export function EditorMock({ t }: { t: MockTheme }) {
  return (
    <Chrome t={t} title="Cue — Editor">
      <div className="grid grid-cols-[1.3fr_1fr] gap-3">
        {/* transcript */}
        <div className="space-y-1.5">
          {[90, 70, 100, 55, 80].map((w, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <span className="font-sans text-[9px]" style={{ color: t.subtext }}>0:0{i}</span>
              <span className="h-2 rounded" style={{ width: `${w}%`, background: i === 2 ? `${t.accent}55` : t.panel }} />
            </div>
          ))}
        </div>
        {/* preview */}
        <div className="aspect-video rounded-lg border" style={{ background: t.panel, borderColor: t.border }} />
      </div>
      {/* timeline */}
      <div className="mt-3 space-y-1.5">
        {[t.accent, t.subtext].map((c, i) => (
          <div key={i} className="flex h-5 items-center gap-1 rounded-md border px-1" style={{ borderColor: t.border }}>
            {Array.from({ length: 9 }).map((_, j) => (
              <span key={j} className="h-2.5 flex-1 rounded-sm" style={{ background: c, opacity: i === 0 ? 0.5 : 0.2 }} />
            ))}
          </div>
        ))}
      </div>
    </Chrome>
  );
}
