'use client';

import { motion, useReducedMotion } from 'framer-motion';
import Link from 'next/link';
import {
  Radio, Video, ChevronRight, Clock, Calendar, TrendingUp, Eye, MessageCircle, Sprout, ArrowUpRight,
  Languages, AudioLines, Clapperboard, Sparkles, ArrowRight, FileEdit, Plus, type LucideIcon,
} from 'lucide-react';
import { DashboardShell } from '@/components/cue';
import { BrandIcon, type BrandName } from '@/components/dark/BrandIcon';
import { FeaturedTile, WorkCard, Thumb, type WorkItem, type FeaturedItem } from '@/components/cue/dashboard/MediaTiles';
import { MeshBackdrop } from '@/components/dark/MeshBackdrop';

/**
 * Cue dashboard — cinematic control-room. Balanced mesh banner (greeting +
 * live/today status panel), content-forward, lime = live energy.
 */
const EASE = [0.22, 0.61, 0.36, 1] as const;

const FEATURED: FeaturedItem = { title: 'Founder interview — Mara Chen', meta: 'auto-clipping', duration: '1:02:30', progress: 64, variant: 'studio' };
const WORK: WorkItem[] = [
  { id: '1', title: 'The Daily Loop · Ep. 24', meta: '3 recordings · 2h ago', duration: '48:12', variant: 'studio' },
  { id: '2', title: 'Launch livestream replay', meta: '4 recordings · 3d ago', duration: '2:14:00', variant: 'stream' },
  { id: '3', title: 'Solo: weekly rant', meta: '1 recording · 5d ago', duration: '22:04', variant: 'solo' },
  { id: '4', title: 'Q&A with the community', meta: '2 recordings · 1w ago', duration: '37:20', variant: 'studio' },
];
const UPCOMING = [
  { id: '2', title: 'Guest: Hana Sato', when: 'Today, 4:00 PM' },
  { id: '3', title: 'Team standup', when: 'Tomorrow, 9:30 AM' },
];
const CLIPS: { id: string; platform: string; views?: string; rendering?: number }[] = [
  { id: '1', platform: 'TikTok', views: '12.4k' },
  { id: '2', platform: 'Reels', views: '8.1k' },
  { id: '3', platform: 'Shorts', rendering: 70 },
  { id: '4', platform: 'TikTok', views: '3.0k' },
  { id: '5', platform: 'X', views: '920' },
  { id: '6', platform: 'Reels', views: '5.6k' },
];
const AI_TOOLS: { icon: LucideIcon; title: string; desc: string; pro: boolean }[] = [
  { icon: Clapperboard, title: 'Magic Clips', desc: 'Long video → vertical shorts, auto-cut & captioned.', pro: true },
  { icon: Languages, title: 'AI Translate', desc: 'Dub & lip-sync into 30 languages.', pro: true },
  { icon: AudioLines, title: 'Magic Audio', desc: 'Studio-quality sound, one click.', pro: false },
  { icon: Sparkles, title: 'Show Notes', desc: 'Summaries, chapters & quotes.', pro: true },
];

export function Overview() {
  const reduce = useReducedMotion() ?? false;
  const run = !reduce;

  return (
    <DashboardShell bleed user={{ name: 'Maya Okafor' }}>
      {/* ── MESH BANNER: greeting + live/today status panel ───────────── */}
      <section className="relative overflow-hidden border-b border-white/[0.06]">
        <div className="absolute inset-0"><MeshBackdrop /></div>
        <div className="relative z-10 mx-auto grid max-w-[1320px] grid-cols-1 items-center gap-8 px-8 py-10 lg:grid-cols-[1.25fr_1fr]">
          {/* left: greeting + actions */}
          <motion.div initial={run ? { opacity: 0, y: 14 } : false} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: EASE }}>
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 font-cockpit text-[11px] uppercase tracking-[0.16em] text-white/60 backdrop-blur">
              <span className="h-1.5 w-1.5 rounded-full bg-cue-lime" /> studio ready
            </div>
            <h1 className="mt-4 font-display text-[clamp(2rem,3.6vw,2.9rem)] font-medium leading-[1.05] tracking-[-0.02em] text-white">
              Good evening, Maya.
            </h1>
            <p className="mt-2 max-w-md text-[15px] text-white/55">What are you making today? Your studio is set and ready.</p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link href="/dashboard/projects/new" className="group inline-flex items-center gap-2.5 rounded-full bg-cue-lime px-6 py-3 text-base font-medium text-cue-bg transition-transform hover:scale-[1.02] focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">
                <Radio size={18} /> Go live <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" />
              </Link>
              <Link href="/dashboard/projects/new" className="inline-flex items-center gap-2 rounded-full border border-white/15 px-5 py-3 text-base font-medium text-white transition-colors hover:bg-white/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">
                <Video size={16} className="text-cue-lime" /> Record
              </Link>
            </div>
          </motion.div>

          {/* right: live / today status panel (fills height, not a duplicate) */}
          <motion.div
            initial={run ? { opacity: 0, y: 16 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.1, ease: EASE }}
            className="overflow-hidden rounded-cue-xl border border-white/10 bg-cue-surface/70 backdrop-blur-xl"
          >
            {/* live now */}
            <div className="flex items-center gap-3 border-b border-white/[0.06] p-4">
              <span className="grid h-10 w-10 flex-shrink-0 place-items-center rounded-cue bg-cue-danger/15 text-cue-danger">
                <Radio size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-white">Weekly show</span>
                  <span className="inline-flex items-center gap-1 font-cockpit text-[10px] font-bold uppercase tracking-wider text-cue-lime"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cue-lime" />Live</span>
                </div>
                <div className="mt-0.5 text-xs text-white/50">Now · streaming to 4 platforms</div>
              </div>
              <span className="font-cockpit text-sm tabular-nums text-white/70">1.2k</span>
            </div>
            {/* up next */}
            <div className="flex items-center justify-between px-4 pb-2 pt-3">
              <span className="font-cockpit text-[10px] uppercase tracking-wider text-white/40">Up next</span>
              <Link href="/dashboard/schedule" className="inline-flex items-center gap-1 text-[11px] text-white/45 transition-colors hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">Schedule <ChevronRight size={12} /></Link>
            </div>
            <div className="px-2 pb-3">
              {UPCOMING.map((u) => (
                <div key={u.id} className="flex items-center gap-3 rounded-cue px-2 py-2 transition-colors hover:bg-white/[0.03]">
                  <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-cue border border-white/[0.06] text-white/45"><Calendar size={14} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm text-white/85">{u.title}</div>
                    <div className="flex items-center gap-1 text-xs text-white/40"><Clock size={11} /> {u.when}</div>
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        </div>
      </section>

      {/* ── BODY ──────────────────────────────────────────────────────── */}
      <div className="mx-auto max-w-[1320px] space-y-12 px-8 py-10">

        {/* FOCAL: featured cinematic tile + recent work peek */}
        <section>
          <div className="mb-4">
            <h2 className="font-display text-xl font-medium tracking-tight text-cue-text">Pick up where you left off</h2>
            <p className="mt-1 text-sm text-cue-muted">Your latest studio is mid-edit and clipping in the background.</p>
          </div>
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[1.45fr_1fr]">
            <div className="aspect-[16/9] overflow-hidden"><FeaturedTile item={FEATURED} /></div>
            {/* side: today's focus — tappable action queue */}
            <div className="flex h-full flex-col rounded-cue-xl border border-white/[0.08] bg-cue-surface p-5">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-cue-text">Today&apos;s focus</span>
                <span className="font-cockpit text-[11px] tabular-nums text-cue-faint">3 to do</span>
              </div>

              <div className="mt-3 flex flex-1 flex-col gap-2">
                {[
                  { icon: Clapperboard, label: 'clips ready to review', count: 3, tone: 'lime' as const },
                  { icon: FileEdit, label: 'draft to publish', count: 1, tone: 'plain' as const },
                  { icon: MessageCircle, label: 'comments to approve', count: 2, tone: 'plain' as const },
                ].map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.label}
                      className="group flex items-center gap-3 rounded-cue border border-white/[0.06] bg-cue-raised/40 px-3 py-2.5 text-left transition-colors hover:border-cue-lime/30 hover:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
                    >
                      <span className={`grid h-8 w-8 flex-shrink-0 place-items-center rounded-cue ${t.tone === 'lime' ? 'border border-cue-lime/25 bg-cue-lime/[0.08] text-cue-lime' : 'border border-white/[0.06] bg-cue-surface text-cue-muted'}`}>
                        <Icon size={15} strokeWidth={1.75} />
                      </span>
                      <span className="flex-1 text-sm text-cue-text">
                        <span className="font-display text-base font-medium tabular-nums">{t.count}</span>{' '}
                        <span className="text-cue-muted">{t.label}</span>
                      </span>
                      <ArrowRight size={15} className="flex-shrink-0 text-cue-faint transition-all group-hover:translate-x-0.5 group-hover:text-cue-lime" />
                    </button>
                  );
                })}
              </div>

              {/* connected platforms */}
              <div className="mt-4 border-t border-white/[0.06] pt-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-cockpit text-[10px] uppercase tracking-wider text-cue-faint">Connected</span>
                  <button className="font-cockpit text-[11px] text-cue-muted transition-colors hover:text-cue-lime focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">Manage</button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(['youtube', 'tiktok', 'instagram', 'x'] as BrandName[]).map((p) => (
                    <span key={p} className="grid h-8 w-8 place-items-center rounded-cue border border-white/[0.08] bg-cue-raised text-cue-muted" title={p}>
                      <BrandIcon name={p} size={14} />
                    </span>
                  ))}
                  <button className="grid h-8 w-8 place-items-center rounded-cue border border-dashed border-white/15 text-cue-faint transition-colors hover:border-cue-lime/40 hover:text-cue-lime focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40" aria-label="Connect a platform">
                    <Plus size={14} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* RECENT WORK */}
        <Section title="Recent work" cta="All studios" href="/dashboard/projects">
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {WORK.map((w, i) => <WorkCard key={w.id} w={w} index={i} />)}
          </div>
        </Section>

        {/* FRESH CLIPS rail */}
        <Section title="Fresh clips" cta="Clip library" href="/dashboard/grow">
          <div className="flex gap-3 overflow-x-auto pb-1">
            {CLIPS.map((c, i) => (
              <motion.div
                key={c.id}
                initial={run ? { opacity: 0, y: 8 } : false}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: i * 0.04, ease: EASE }}
                className="group relative w-[104px] flex-shrink-0 overflow-hidden rounded-cue border border-white/[0.08]"
              >
                <div className="relative aspect-[9/16]">
                  <div className="absolute inset-0 transition-transform duration-[400ms] group-hover:scale-[1.05]"><Thumb variant="solo" /></div>
                  <span className="absolute left-1.5 top-1.5 rounded bg-black/55 px-1.5 py-0.5 font-cockpit text-[9px] text-white backdrop-blur">{c.platform}</span>
                  {typeof c.rendering === 'number' ? (
                    <div className="absolute inset-x-1.5 bottom-1.5">
                      <div className="h-1 overflow-hidden rounded-full bg-black/50"><motion.div className="h-full bg-cue-lime" initial={{ width: 0 }} animate={{ width: `${c.rendering}%` }} transition={{ duration: 1.4, repeat: Infinity, ease: 'linear' }} /></div>
                      <div className="mt-1 text-center font-cockpit text-[9px] text-cue-lime">rendering</div>
                    </div>
                  ) : (
                    <span className="absolute bottom-1.5 left-1.5 rounded bg-black/55 px-1.5 py-0.5 font-cockpit text-[9px] tabular-nums text-white backdrop-blur">▶ {c.views}</span>
                  )}
                </div>
              </motion.div>
            ))}
          </div>
        </Section>

        {/* ── ANALYTICS SNAPSHOT + GROW ─────────────────────────────────── */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* analytics snapshot */}
          <div className="rounded-cue-xl border border-white/[0.08] bg-cue-surface p-5">
            <div className="mb-4 flex items-start justify-between">
              <div>
                <h2 className="font-display text-lg font-medium tracking-tight text-cue-text">This week</h2>
                <p className="mt-0.5 text-sm text-cue-muted">How your content is performing across platforms.</p>
              </div>
              <Link href="/dashboard/analytics" className="inline-flex items-center gap-1 text-sm text-cue-muted transition-colors hover:text-cue-lime focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">Analytics <ChevronRight size={14} /></Link>
            </div>
            <div className="grid grid-cols-3 gap-4">
              {[
                { icon: Eye, label: 'Views', value: '128k', delta: '+22%' },
                { icon: TrendingUp, label: 'Watch time', value: '3.4k h', delta: '+15%' },
                { icon: MessageCircle, label: 'Comments', value: '2,140', delta: '+38%' },
              ].map((m) => {
                const Icon = m.icon;
                return (
                  <div key={m.label}>
                    <div className="flex items-center gap-1.5 text-cue-faint"><Icon size={13} /><span className="font-cockpit text-[10px] uppercase tracking-wider">{m.label}</span></div>
                    <div className="mt-1.5 font-display text-2xl font-medium tabular-nums tracking-tight text-cue-text">{m.value}</div>
                    <div className="mt-0.5 font-cockpit text-[11px] text-cue-success">{m.delta}</div>
                  </div>
                );
              })}
            </div>
            {/* mini sparkline-ish trend */}
            <div className="mt-5 flex h-12 items-end gap-1">
              {[28, 36, 30, 44, 40, 56, 52, 68, 60, 80, 74, 96].map((h, i) => (
                <motion.span
                  key={i}
                  className="flex-1 rounded-sm bg-cue-lime/30"
                  initial={run ? { height: 0 } : false}
                  animate={{ height: `${h}%` }}
                  transition={{ duration: 0.4, delay: i * 0.03, ease: EASE }}
                  style={{ minHeight: 3 }}
                />
              ))}
            </div>
          </div>

          {/* grow teaser */}
          <Link
            href="/dashboard/grow"
            className="group relative flex flex-col justify-between overflow-hidden rounded-cue-xl border border-cue-lime/20 bg-cue-surface p-5 transition-colors hover:border-cue-lime/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
          >
            <div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-cue-lime/[0.07] blur-3xl transition-all duration-500 group-hover:bg-cue-lime/[0.12]" />
            <div className="relative">
              <div className="flex items-center justify-between">
                <span className="grid h-10 w-10 place-items-center rounded-cue border border-cue-lime/25 bg-cue-lime/[0.06] text-cue-lime"><Sprout size={18} /></span>
                <span className="rounded-full border border-cue-lime/30 bg-cue-lime/10 px-2 py-0.5 font-cockpit text-[10px] font-medium uppercase tracking-wider text-cue-lime">New</span>
              </div>
              <h2 className="mt-4 font-display text-xl font-medium tracking-tight text-cue-text">Grow on autopilot</h2>
              <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-cue-muted">
                Auto-reply to comments &amp; story DMs on your Reels and posts, and schedule cross-platform publishing — turn engagement into followers.
              </p>
            </div>
            <span className="relative mt-5 inline-flex items-center gap-1.5 font-cockpit text-[12px] font-medium text-cue-lime">
              Set up automations <ArrowUpRight size={14} className="transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </span>
          </Link>
        </div>

        {/* AI TOOLS */}
        <Section title="AI tools" cta="See all" sub="Turn one recording into a week of content." href="/dashboard/grow">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {AI_TOOLS.map((t, i) => {
              const Icon = t.icon;
              return (
                <motion.button
                  key={t.title}
                  initial={run ? { opacity: 0, y: 8 } : false}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, delay: i * 0.04, ease: EASE }}
                  className="group relative overflow-hidden rounded-cue-lg border border-white/[0.08] bg-cue-surface p-5 text-left transition-colors hover:border-cue-lime/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
                >
                  <div className="pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full bg-cue-lime/0 blur-2xl transition-all duration-500 group-hover:bg-cue-lime/10" />
                  <div className="relative flex items-start justify-between">
                    <span className="grid h-10 w-10 place-items-center rounded-cue border border-cue-lime/25 bg-cue-lime/[0.06] text-cue-lime"><Icon size={18} strokeWidth={1.75} /></span>
                    {t.pro && <span className="rounded-full border border-cue-lime/30 bg-cue-lime/10 px-2 py-0.5 font-cockpit text-[10px] font-medium uppercase tracking-wider text-cue-lime">Pro</span>}
                  </div>
                  <h3 className="relative mt-3.5 font-display text-base font-medium tracking-tight text-cue-text">{t.title}</h3>
                  <p className="relative mt-1 text-xs leading-relaxed text-cue-muted">{t.desc}</p>
                </motion.button>
              );
            })}
          </div>
        </Section>
      </div>
    </DashboardShell>
  );
}

function Section({ title, sub, cta, href, children }: { title: string; sub?: string; cta: string; href: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-4 flex items-end justify-between">
        <div>
          <h2 className="font-display text-xl font-medium tracking-tight text-cue-text">{title}</h2>
          {sub && <p className="mt-1 text-sm text-cue-muted">{sub}</p>}
        </div>
        <Link href={href} className="inline-flex items-center gap-1 text-sm text-cue-muted transition-colors hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">{cta} <ChevronRight size={14} /></Link>
      </div>
      {children}
    </section>
  );
}
