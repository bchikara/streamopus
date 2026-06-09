'use client';

import { motion } from 'framer-motion';
import { Play, Clock, Radio, Calendar, MoreHorizontal, Mic } from 'lucide-react';

const EASE = [0.22, 0.61, 0.36, 1] as const;

const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='100'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";

/**
 * Thumb — a cinematic, believable "video frame". Desaturated dark scene with a
 * soft key-light, a faint subject silhouette, letterbox feel, and grain — reads
 * as real footage, not a saturated placeholder. Optional REC/LIVE chrome.
 */
export function Thumb({
  variant = 'studio', live = false, className = '',
}: { variant?: 'studio' | 'solo' | 'stream'; live?: boolean; className?: string }) {
  return (
    <div className={`relative h-full w-full overflow-hidden bg-[#0C0A09] ${className}`}>
      {/* moody scene base — near-monochrome, warm */}
      <div className="absolute inset-0" style={{ background: 'radial-gradient(110% 90% at 32% 22%, #23201c, #131110 55%, #0b0a09)' }} />
      {/* soft key light from upper right */}
      <div className="absolute inset-0" style={{ background: 'radial-gradient(38% 46% at 72% 30%, rgba(245,240,230,0.10), transparent 70%)' }} />

      {variant === 'studio' && (
        <div className="absolute inset-[7%] grid grid-cols-2 grid-rows-2 gap-[3px]">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="relative overflow-hidden rounded-[3px]" style={{ background: 'linear-gradient(160deg, #201d1a, #100e0d)' }}>
              {/* subject silhouette */}
              <div className="absolute bottom-0 left-1/2 h-[60%] w-[42%] -translate-x-1/2 rounded-t-full bg-black/40" />
              <div className="absolute left-1/2 top-[34%] h-[26%] w-[26%] -translate-x-1/2 rounded-full bg-black/35" />
            </div>
          ))}
        </div>
      )}
      {variant === 'solo' && (
        <>
          <div className="absolute bottom-0 left-1/2 h-[58%] w-[34%] -translate-x-1/2 rounded-t-[50%] bg-black/45" />
          <div className="absolute left-1/2 top-[30%] h-[20%] w-[20%] -translate-x-1/2 rounded-full bg-black/40" />
        </>
      )}
      {variant === 'stream' && (
        <>
          <div className="absolute inset-[8%] rounded-[4px] border border-white/[0.05] bg-black/25" />
          <div className="absolute bottom-[10%] right-[8%] h-[34%] w-[26%] overflow-hidden rounded-[3px] border border-white/10 bg-[#16130f]">
            <div className="absolute bottom-0 left-1/2 h-[60%] w-[50%] -translate-x-1/2 rounded-t-full bg-black/40" />
          </div>
        </>
      )}

      {/* letterbox + grain + vignette = cinematic */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[8%] bg-black/40" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[8%] bg-black/40" />
      <div className="pointer-events-none absolute inset-0 opacity-[0.07] mix-blend-overlay" style={{ backgroundImage: GRAIN }} />
      <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(130% 120% at 50% 45%, transparent 50%, rgba(0,0,0,0.55))' }} />

      {live && (
        <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1.5 rounded bg-cue-danger px-1.5 py-0.5 font-cockpit text-[10px] font-bold uppercase tracking-wider text-white">
          <span className="h-1.5 w-1.5 rounded-full bg-white" /> Live
        </span>
      )}
    </div>
  );
}

/* ── Featured "now" tile — the dominant focal card ─────────────────────────── */
export type FeaturedItem = {
  title: string; meta: string; duration: string; progress?: number;
  variant?: 'studio' | 'solo' | 'stream'; live?: boolean;
};

export function FeaturedTile({ item }: { item: FeaturedItem }) {
  return (
    <motion.button
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: EASE }}
      className="group relative block h-full w-full overflow-hidden rounded-cue-xl border border-white/[0.08] text-left shadow-[0_1px_0_0_rgba(255,255,255,0.05)_inset,0_40px_90px_-50px_rgba(0,0,0,1)] transition-colors hover:border-cue-lime/35 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
    >
      <div className="absolute inset-0 transition-transform duration-[400ms] group-hover:scale-[1.03]">
        <Thumb variant={item.variant ?? 'studio'} live={item.live} />
      </div>
      {/* bottom scrim for legible text over footage */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent" />
      {/* play affordance */}
      <span className="absolute left-1/2 top-1/2 grid h-16 w-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/40 text-white opacity-0 backdrop-blur-sm transition-all duration-200 group-hover:scale-105 group-hover:opacity-100">
        <Play size={24} className="ml-0.5 fill-current" />
      </span>

      <div className="absolute inset-x-0 bottom-0 p-6">
        <div className="font-cockpit text-[11px] uppercase tracking-[0.16em] text-cue-lime">{item.live ? 'On air now' : 'Continue editing'}</div>
        <h3 className="mt-2 font-display text-[clamp(1.5rem,2.6vw,2rem)] font-medium leading-tight tracking-tight text-white">{item.title}</h3>
        <div className="mt-1.5 flex items-center gap-2 text-sm text-white/55">
          <span>{item.meta}</span><span>·</span><span className="tabular-nums">{item.duration}</span>
        </div>
        {typeof item.progress === 'number' && (
          <div className="mt-4 flex items-center gap-3">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/15">
              <motion.div className="h-full rounded-full bg-cue-lime" initial={{ width: 0 }} animate={{ width: `${item.progress}%` }} transition={{ duration: 0.6, delay: 0.2, ease: EASE }} />
            </div>
            <span className="font-cockpit text-[11px] tabular-nums text-white/70">{item.progress}%</span>
          </div>
        )}
      </div>
    </motion.button>
  );
}

/* ── Compact media card (recent work grid) ─────────────────────────────────── */
export type WorkItem = { id: string; title: string; meta: string; duration: string; variant?: 'studio' | 'solo' | 'stream' };

export function WorkCard({ w, index = 0 }: { w: WorkItem; index?: number }) {
  return (
    <motion.button
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, delay: index * 0.04, ease: EASE }}
      className="group block w-full text-left focus:outline-none"
    >
      <div className="relative aspect-video overflow-hidden rounded-cue-lg border border-white/[0.08] shadow-[0_20px_44px_-30px_rgba(0,0,0,1)] transition-all duration-200 group-hover:border-cue-lime/30 group-focus-visible:ring-2 group-focus-visible:ring-cue-lime/40">
        <div className="absolute inset-0 transition-transform duration-[400ms] group-hover:scale-[1.04]">
          <Thumb variant={w.variant ?? 'solo'} />
        </div>
        <span className="absolute left-1/2 top-1/2 grid h-10 w-10 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white opacity-0 backdrop-blur-sm transition-all duration-200 group-hover:scale-105 group-hover:opacity-100">
          <Play size={15} className="ml-0.5 fill-current" />
        </span>
        <span className="absolute bottom-2 right-2 rounded bg-black/65 px-1.5 py-0.5 font-cockpit text-[10px] tabular-nums text-white backdrop-blur-sm">{w.duration}</span>
      </div>
      <div className="mt-2.5 px-0.5">
        <div className="truncate text-sm font-medium text-cue-text transition-colors group-hover:text-cue-lime">{w.title}</div>
        <div className="mt-0.5 truncate text-xs text-cue-faint">{w.meta}</div>
      </div>
    </motion.button>
  );
}

/* ── Upcoming session row ──────────────────────────────────────────────────── */
export type SessionItem = { id: string; title: string; when: string; live?: boolean };

export function SessionRow({ s }: { s: SessionItem }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/[0.02]">
      <span className={`grid h-9 w-9 flex-shrink-0 place-items-center rounded-cue border ${s.live ? 'border-cue-lime/30 bg-cue-lime/[0.08] text-cue-lime' : 'border-white/[0.06] bg-cue-raised text-cue-muted'}`}>
        {s.live ? <Radio size={16} /> : <Calendar size={16} />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium text-cue-text">{s.title}</span>
          {s.live && <span className="inline-flex items-center gap-1 font-cockpit text-[10px] font-bold uppercase tracking-wider text-cue-lime"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cue-lime" />Live</span>}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-cue-faint"><Clock size={11} /> {s.when}</div>
      </div>
      <button className="rounded-cue p-1.5 text-cue-faint transition-colors hover:bg-white/[0.05] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40" aria-label="Options">
        <MoreHorizontal size={16} />
      </button>
    </div>
  );
}

export { Mic };
