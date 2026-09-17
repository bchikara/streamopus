'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Scissors, Send, MessageCircle, Check, ChevronRight, Sparkles,
  Plug, Video, Zap, TrendingUp, type LucideIcon,
} from 'lucide-react';
import { DashboardShell, Badge, Button } from '@/components/cue';
import { PreviewBanner } from '@/components/cue/dashboard/PreviewBanner';
import { ClipReviewSheet } from '@/components/cue/dashboard/ClipReviewSheet';
import { useClips } from '@/hooks/useClips';
import { BrandIcon, type BrandName } from '@/components/dark/BrandIcon';
import { ScrollLottie } from '@/components/dark/ScrollLottie';

/* ------------------------------------------------------------------ *
 * Grow — a creator's "growth team". Readiness-first: shows what's set
 * up + the payoff, then becomes a living workers board where each
 * worker (Clipper / Publisher / Engager) runs MANUAL or AUTO, opted
 * into one at a time (beta rollout). Human-in-the-loop: workers
 * propose, the user approves — except pre-approved "safe" replies
 * which auto-send.
 *
 * Build order, and what is REAL as of 2026-07-28:
 *   1. Clipper   — REAL. Reads GET /api/clips; count, summary and the Review
 *                  CTA all come from detected clips. Rendering media is not
 *                  built yet, so the review sheet offers keep/discard only.
 *   2. Publisher — still mock (scheduling UI only; posting APIs deferred)
 *   3. Engager   — still mock, gated 'soon'
 *
 * The Publisher/Engager summaries in INITIAL_WORKERS below are placeholder
 * copy. Do not add numbers to them that the product cannot back — the Clipper
 * card used to claim "Found 3 clips from Episode 12" with an inert button,
 * which is the same class of problem as the fake dashboard data in P0-1.
 * ------------------------------------------------------------------ */

type Mode = 'manual' | 'auto';
type Rollout = 'live' | 'beta' | 'soon';

const PLATFORMS: BrandName[] = ['youtube', 'tiktok', 'instagram', 'x'];

const STEPS: { id: string; icon: LucideIcon; label: string; detail: string; done: boolean }[] = [
  { id: 'connect', icon: Plug, label: 'Connect a platform', detail: 'YouTube, Instagram connected', done: true },
  { id: 'record', icon: Video, label: 'Record something', detail: '12 recordings in your studios', done: true },
  // `detail`/`done` are replaced at render time from real clip data (see
  // `steps` in the component) — these are the pre-fetch fallback.
  { id: 'clips', icon: Scissors, label: 'Find your best clips', detail: 'Checking your recordings…', done: false },
  { id: 'autopilot', icon: Zap, label: 'Turn on autopilot', detail: 'Workers draft clips, posts & replies — you approve', done: false },
];

interface Worker {
  id: string;
  icon: LucideIcon;
  lottie: string;            // recolored lime Lottie in /public/animations
  name: string;
  rollout: Rollout;
  mode: Mode;
  summary: string;
  cta: { label: string; kind: 'review' | 'approve' };
}

const INITIAL_WORKERS: Worker[] = [
  // Clipper's summary and CTA are overridden at render time from real API data;
  // these values are only the pre-fetch fallback.
  { id: 'clipper', icon: Scissors, lottie: 'ai-brain-lime', name: 'Clipper', rollout: 'live', mode: 'auto', summary: 'Looking for clips in your recordings…', cta: { label: 'Review', kind: 'review' } },
  { id: 'publisher', icon: Send, lottie: 'rocket-lime', name: 'Publisher', rollout: 'beta', mode: 'manual', summary: '5 posts drafted for Tue & Thu, 6–8 PM (your best windows).', cta: { label: 'Approve', kind: 'approve' } },
  { id: 'engager', icon: MessageCircle, lottie: 'chat-lime', name: 'Engager', rollout: 'soon', mode: 'manual', summary: 'Auto-reply to comments & DMs. Safe templates send instantly; the rest you approve.', cta: { label: 'Review 8', kind: 'review' } },
];

// Mono-accent: Live = lime (active), Beta/Soon = neutral (label carries the
// meaning) — avoids competing bright colors against the lime hero accent.
const ROLLOUT_BADGE: Record<Rollout, { tone: 'lime' | 'neutral'; label: string }> = {
  live: { tone: 'lime', label: 'Live' },
  beta: { tone: 'neutral', label: 'Beta' },
  soon: { tone: 'neutral', label: 'Soon' },
};

const FEED = [
  { icon: Scissors, lead: 'Clipper', text: 'pulled “The one mistake everyone makes” (0:42) — virality 94', ago: 'just now' },
  { icon: Send, lead: 'Publisher', text: 'scheduled 2 posts to YouTube & Instagram for Tue 6 PM', ago: '4m' },
  { icon: MessageCircle, lead: 'Engager', text: 'auto-replied to 6 “where’s the link?” comments (safe template)', ago: '12m' },
  { icon: TrendingUp, lead: 'This week', text: '5 posts · 4.2k reach +18% · 38 new followers', ago: 'today' },
];

function ModeToggle({ mode, onChange }: { mode: Mode; onChange: (m: Mode) => void }) {
  return (
    <div className="inline-flex rounded-full border border-white/10 bg-white/[0.04] p-0.5 text-xs font-semibold">
      {(['manual', 'auto'] as Mode[]).map((m) => (
        <button
          key={m}
          onClick={() => onChange(m)}
          className={`rounded-full px-3 py-1 transition-colors ${mode === m ? 'bg-cue-lime text-cue-bg' : 'text-cue-muted hover:text-cue-text'}`}
        >
          {m === 'manual' ? 'Manual' : 'Auto'}
        </button>
      ))}
    </div>
  );
}

export default function GrowPage() {
  const [setUp, setSetUp] = useState(false);
  const [workers, setWorkers] = useState<Worker[]>(INITIAL_WORKERS);
  const [showClips, setShowClips] = useState(false);

  // Clipper is the one worker with a real backend, so its card reads from the
  // API instead of the mock consts above.
  const {
    clips, loading: clipsLoading, loaded: clipsLoaded,
    updateClip, renderClip, getDownloadUrl,
  } = useClips();

  const clipperSummary = clipsLoading || !clipsLoaded
    ? 'Looking for clips in your recordings…'
    : clips.length > 0
      ? `Found ${clips.length} clip${clips.length === 1 ? '' : 's'} across your recordings — ranked by transcript signals.`
      : 'No clips yet. Record something with speech and Clipper will suggest cuts once the transcript is ready.';

  // The clips step is the one with a real backend behind it, so it reports
  // actual state rather than a hardcoded "3 clips ready".
  const steps = STEPS.map((s) =>
    s.id === 'clips'
      ? {
          ...s,
          done: clips.length > 0,
          detail: !clipsLoaded
            ? 'Checking your recordings…'
            : clips.length > 0
              ? `${clips.length} clip${clips.length === 1 ? '' : 's'} suggested`
              : 'Record something with speech to get suggestions',
        }
      : s,
  );

  const doneCount = steps.filter((s) => s.done).length + (setUp ? 1 : 0);
  const total = steps.length;
  const setMode = (id: string, mode: Mode) => setWorkers((ws) => ws.map((w) => (w.id === id ? { ...w, mode } : w)));

  return (
    <DashboardShell title="Grow">
      <div className="mx-auto max-w-2xl">
        <PreviewBanner
          feature="Grow"
          note="The Grow workers (Clipper, Publisher, Engager) aren’t live yet — this page is a preview with illustrative sample data. Nothing here reflects your account."
        />
      </div>
      <AnimatePresence mode="wait">
        {!setUp ? (
          /* ---------- STATE A: readiness hub ---------- */
          <motion.div
            key="ready"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="mx-auto max-w-2xl"
          >
            <div className="mb-1 flex items-center justify-between">
              <h1 className="font-display text-2xl font-medium tracking-tight text-cue-text">Grow on autopilot</h1>
              <div className="flex items-center gap-2 text-sm text-cue-muted">
                <span className="flex gap-1">
                  {Array.from({ length: total }).map((_, i) => (
                    <span key={i} className={`h-2 w-2 rounded-full transition-colors ${i < doneCount ? 'bg-cue-lime' : 'bg-white/15'}`} />
                  ))}
                </span>
                {doneCount} of {total}
              </div>
            </div>
            <p className="mb-6 text-sm text-cue-muted">
              Set these up once — then your growth runs with one-tap approvals. Nothing goes live without your OK.
            </p>

            <div className="space-y-2.5">
              {steps.map((s, i) => {
                const Icon = s.icon;
                const isNext = !s.done;
                return (
                  <motion.div
                    key={s.id}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: i * 0.06 }}
                    className={`flex items-center gap-4 rounded-cue-lg border px-4 py-3.5 ${
                      isNext ? 'border-cue-lime/40 bg-cue-lime/[0.04]' : 'border-white/[0.08] bg-cue-surface'
                    }`}
                  >
                    <span className={`grid h-7 w-7 flex-none place-items-center rounded-full ${s.done ? 'bg-cue-lime text-cue-bg' : 'border-2 border-white/15'}`}>
                      {s.done && <Check size={15} strokeWidth={3} />}
                    </span>
                    <span className="grid h-9 w-9 flex-none place-items-center rounded-cue bg-cue-raised text-cue-muted">
                      <Icon size={17} strokeWidth={1.75} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-cue-text">{s.label}</span>
                      <span className="block text-sm text-cue-muted">{s.detail}</span>
                    </span>
                  </motion.div>
                );
              })}
            </div>

            <Button className="mt-5 w-full justify-center" onClick={() => setSetUp(true)}>
              <Zap size={16} /> Turn on autopilot
            </Button>
            <p className="mt-3 text-center text-xs text-cue-faint">
              You stay in control — flip each worker to Manual or Auto, one at a time.
            </p>
          </motion.div>
        ) : (
          /* ---------- STATE B: living growth-team board ---------- */
          <motion.div
            key="team"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="relative mx-auto max-w-4xl"
          >
            {/* ambient lime glow */}
            <motion.div
              aria-hidden
              className="pointer-events-none absolute -top-10 right-0 h-48 w-48 rounded-full bg-cue-lime/[0.08] blur-3xl"
              animate={{ opacity: [0.5, 0.85, 0.5], scale: [0.95, 1.05, 0.95] }}
              transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
            />

            <div className="mb-1 flex items-center justify-between">
              <h1 className="font-display text-2xl font-medium tracking-tight text-cue-text">Your growth team</h1>
              <span className="inline-flex items-center gap-2 rounded-full border border-cue-lime/30 bg-cue-lime/10 px-3 py-1.5 text-xs font-semibold text-cue-lime">
                <span className="h-2 w-2 animate-pulse rounded-full bg-cue-lime" /> Autopilot on
              </span>
            </div>
            <p className="mb-6 text-sm text-cue-muted">
              Workers turning your recordings into reach. <span className="text-cue-text">Nothing goes live without your OK.</span>{' '}
              <button onClick={() => setSetUp(false)} className="text-cue-muted underline-offset-2 transition-colors hover:text-cue-text hover:underline">Setup</button>
            </p>

            {/* worker cards */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {workers.map((w, i) => {
                const badge = ROLLOUT_BADGE[w.rollout];
                const locked = w.rollout === 'soon';
                const working = w.mode === 'auto' && !locked;
                return (
                  <motion.div
                    key={w.id}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.08 }}
                    className={`relative overflow-hidden rounded-cue-xl border p-5 ${
                      working ? 'border-cue-lime/25' : 'border-white/[0.08]'
                    } bg-gradient-to-b from-cue-surface to-cue-surface/60 ${locked ? 'opacity-80' : ''}`}
                  >
                    {working && <div className="pointer-events-none absolute -right-8 -top-8 h-24 w-24 rounded-full bg-cue-lime/[0.12] blur-2xl" />}
                    <div className="relative mb-3 grid h-14 w-14 place-items-center rounded-cue-lg bg-cue-raised">
                      {/* lime-recolored authored Lottie — loops while the worker
                          is on Auto ('working'); holds a frame otherwise. */}
                      <ScrollLottie name={w.lottie} loop={working} className={`h-11 w-11 ${locked ? 'opacity-40 grayscale' : ''}`} />
                      {working && (
                        <motion.span
                          className="absolute -right-1 -top-1 h-3 w-3 rounded-full bg-cue-lime ring-2 ring-cue-surface"
                          animate={{ scale: [1, 1.3, 1], opacity: [0.7, 1, 0.7] }}
                          transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
                        />
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-cue-text">{w.name}</span>
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                    </div>
                    <p className="mt-2 min-h-[2.5rem] text-sm text-cue-muted">
                      {w.id === 'clipper' ? clipperSummary : w.summary}
                    </p>
                    <div className="mt-4 flex items-center justify-between gap-2">
                      {locked ? (
                        <>
                          <span className="text-xs text-cue-faint">Rolling out</span>
                          <Button size="sm" variant="ghost">Join beta</Button>
                        </>
                      ) : (
                        <>
                          <ModeToggle mode={w.mode} onChange={(m) => setMode(w.id, m)} />
                          {w.id === 'clipper' ? (
                            <Button
                              size="sm"
                              variant="subtle"
                              disabled={clips.length === 0}
                              onClick={() => setShowClips(true)}
                            >
                              {clips.length > 0 ? `Review ${clips.length}` : 'No clips yet'}
                              {clips.length > 0 && <ChevronRight size={14} />}
                            </Button>
                          ) : (
                            <Button size="sm" variant={w.cta.kind === 'approve' ? 'primary' : 'subtle'}>
                              {w.cta.label} <ChevronRight size={14} />
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </motion.div>
                );
              })}
            </div>

            {/* live activity feed */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3 }}
              className="mt-5 rounded-cue-xl border border-white/[0.08] bg-cue-surface p-5"
            >
              <div className="mb-3 flex items-center gap-2">
                <span className="h-2 w-2 animate-pulse rounded-full bg-cue-lime" />
                <h3 className="font-cockpit text-[11px] font-semibold uppercase tracking-wider text-cue-faint">Live activity</h3>
              </div>
              <div className="space-y-px">
                {FEED.map((e, i) => {
                  const Icon = e.icon;
                  return (
                    <motion.div
                      key={i}
                      initial={{ opacity: 0, x: -6 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: 0.35 + i * 0.08 }}
                      className="flex items-center gap-3 border-b border-white/[0.05] py-2.5 text-sm last:border-0"
                    >
                      <span className="grid h-7 w-7 flex-none place-items-center rounded-cue bg-cue-raised text-cue-muted">
                        <Icon size={13} strokeWidth={1.75} />
                      </span>
                      <span className="flex-1 text-cue-muted">
                        <span className="font-medium text-cue-text">{e.lead}</span> {e.text}
                      </span>
                      <span className="text-xs text-cue-faint">{e.ago}</span>
                    </motion.div>
                  );
                })}
              </div>
            </motion.div>

            {/* posting-to strip */}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-cue-lg border border-white/[0.06] bg-cue-surface/60 px-5 py-3.5">
              <div className="flex items-center gap-3">
                <span className="font-cockpit text-[11px] uppercase tracking-wider text-cue-faint">Posting to</span>
                <div className="flex gap-1.5">
                  {PLATFORMS.map((p) => (
                    <span key={p} className="grid h-7 w-7 place-items-center rounded-cue bg-cue-raised text-cue-muted" title={p}>
                      <BrandIcon name={p} size={13} />
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2 text-sm text-cue-muted">
                <Sparkles size={14} className="text-cue-lime" /> Best windows: <span className="text-cue-text">Tue &amp; Thu, 6–8 PM</span>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <ClipReviewSheet
        open={showClips}
        onClose={() => setShowClips(false)}
        clips={clips}
        onUpdate={updateClip}
        onRender={renderClip}
        onDownload={getDownloadUrl}
      />
    </DashboardShell>
  );
}
