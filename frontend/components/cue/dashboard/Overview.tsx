'use client';

import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import Link from 'next/link';
import { useQuery } from '@apollo/client/react';
import {
  Radio, Video, ChevronRight, Clock, Calendar, Sprout, ArrowUpRight,
  Languages, AudioLines, Clapperboard, Sparkles, ArrowRight, Users, type LucideIcon,
} from 'lucide-react';
import { DashboardShell } from '@/components/cue';
import { MeshBackdrop } from '@/components/dark/MeshBackdrop';
import { Section, EASE } from '@/components/cue/dashboard/Section';
import { DemoOverview } from '@/components/cue/dashboard/OverviewDemo';
import { GET_PROJECTS } from '@/lib/graphql/projects';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useSession } from '@/contexts/SessionContext';

/**
 * Overview dispatcher. The real dashboard shows only truthful data; the
 * `/preview/dashboard` design showcase keeps the cinematic sample content,
 * explicitly labeled as such. No user ever sees fake data presented as real.
 */
export function Overview({ demo = false }: { demo?: boolean }) {
  return demo ? <DemoOverview /> : <LiveOverview />;
}

/* ── LIVE: the real dashboard — only truthful data ──────────────────────── */

interface DashProject {
  id: string;
  name: string;
  recordingCount: number;
  editCount: number;
  createdAt: string;
  lastViewedAt?: string | null;
}

function timeGreeting(): string {
  const h = new Date().getHours();
  if (h < 5) return 'Up late';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

/** Combine a session's date + "HH:MM" startTime into a timestamp (NaN-safe). */
function sessionStart(s: { date: string; startTime?: string }): number {
  const d = new Date(s.date);
  if (Number.isNaN(d.getTime())) return Number.MAX_SAFE_INTEGER;
  const [h, m] = (s.startTime || '').split(':').map(Number);
  if (!Number.isNaN(h)) d.setHours(h, Number.isNaN(m) ? 0 : m, 0, 0);
  return d.getTime();
}

function fmtWhen(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (sameDay(d, now)) return `Today, ${time}`;
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  if (sameDay(d, tomorrow)) return `Tomorrow, ${time}`;
  return `${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`;
}

function fmtDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Deterministic hue per studio so covers feel owned, not placeholder-gray. */
function coverHue(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return h;
}

const COMING_SOON: { icon: LucideIcon; title: string; desc: string }[] = [
  { icon: Clapperboard, title: 'Magic Clips', desc: 'Long video → vertical shorts, auto-cut & captioned.' },
  { icon: Languages, title: 'AI Translate', desc: 'Dub & lip-sync into 30 languages.' },
  { icon: AudioLines, title: 'Magic Audio', desc: 'Studio-quality sound, one click.' },
  { icon: Sparkles, title: 'Show Notes', desc: 'Summaries, chapters & quotes.' },
];

function LiveOverview() {
  const reduce = useReducedMotion() ?? false;
  const run = !reduce;

  const { user } = useUserProfile();
  const { sessions } = useSession();
  const { data, loading } = useQuery<{ projects: DashProject[] }>(GET_PROJECTS, {
    variables: { sortBy: 'lastViewed' },
    fetchPolicy: 'cache-and-network',
  });

  // Compute the greeting after mount so SSR and client can't disagree on the hour.
  const [greeting, setGreeting] = useState('Welcome back');
  useEffect(() => { setGreeting(timeGreeting()); }, []);

  const firstName = user?.name?.split(' ')[0];
  const studios = data?.projects ?? [];
  const recent = studios.slice(0, 4);
  const isNew = !loading && studios.length === 0;

  const now = Date.now();
  const live = sessions.find((s) => ['active', 'live'].includes(String(s.status)));
  const upcoming = sessions
    .filter((s) => ['scheduled', 'waiting'].includes(String(s.status)) && sessionStart(s) > now - 30 * 60 * 1000)
    .sort((a, b) => sessionStart(a) - sessionStart(b))
    .slice(0, 3);

  return (
    <DashboardShell bleed user={{ name: user?.name }}>
      {/* ── MESH BANNER: greeting + real status panel ─────────────────── */}
      <section className="relative overflow-hidden border-b border-white/[0.06]">
        <div className="absolute inset-0"><MeshBackdrop /></div>
        <div className="relative z-10 mx-auto grid max-w-[1320px] grid-cols-1 items-center gap-8 px-8 py-10 lg:grid-cols-[1.25fr_1fr]">
          {/* left: greeting + actions */}
          <motion.div initial={run ? { opacity: 0, y: 14 } : false} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: EASE }}>
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 font-cockpit text-[11px] uppercase tracking-[0.16em] text-white/60 backdrop-blur">
              <span className={`h-1.5 w-1.5 rounded-full ${live ? 'animate-pulse bg-cue-danger' : 'bg-cue-lime'}`} /> {live ? 'live now' : 'studio ready'}
            </div>
            <h1 className="mt-4 font-display text-[clamp(2rem,3.6vw,2.9rem)] font-medium leading-[1.05] tracking-[-0.02em] text-white">
              {greeting}{firstName ? `, ${firstName}` : ''}.
            </h1>
            <p className="mt-2 max-w-md text-[15px] text-white/55">
              {isNew ? 'Let’s get your first recording in the can.' : 'What are you making today? Your studio is set and ready.'}
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link href="/dashboard/projects/new" className="group inline-flex items-center gap-2.5 rounded-full bg-cue-lime px-6 py-3 text-base font-medium text-cue-bg transition-transform hover:scale-[1.02] focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">
                <Video size={18} /> Record <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" />
              </Link>
              <Link href="/dashboard/schedule" className="inline-flex items-center gap-2 rounded-full border border-white/15 px-5 py-3 text-base font-medium text-white transition-colors hover:bg-white/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">
                <Calendar size={16} className="text-cue-lime" /> Schedule
              </Link>
            </div>
          </motion.div>

          {/* right: real live / up-next panel */}
          <motion.div
            initial={run ? { opacity: 0, y: 16 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.1, ease: EASE }}
            className="overflow-hidden rounded-cue-xl border border-white/10 bg-cue-surface/70 backdrop-blur-xl"
          >
            {live && (
              <Link href={`/studio/${live.id}`} className="flex items-center gap-3 border-b border-white/[0.06] p-4 transition-colors hover:bg-white/[0.04] focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">
                <span className="grid h-10 w-10 flex-shrink-0 place-items-center rounded-cue bg-cue-danger/15 text-cue-danger">
                  <Radio size={18} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium text-white">{live.name}</span>
                    <span className="inline-flex items-center gap-1 font-cockpit text-[10px] font-bold uppercase tracking-wider text-cue-lime"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cue-lime" />Live</span>
                  </div>
                  <div className="mt-0.5 text-xs text-white/50">Session in progress</div>
                </div>
                <span className="font-cockpit text-[11px] uppercase tracking-wider text-cue-lime">Rejoin</span>
              </Link>
            )}
            <div className="flex items-center justify-between px-4 pb-2 pt-3">
              <span className="font-cockpit text-[10px] uppercase tracking-wider text-white/40">Up next</span>
              <Link href="/dashboard/schedule" className="inline-flex items-center gap-1 text-[11px] text-white/45 transition-colors hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">Schedule <ChevronRight size={12} /></Link>
            </div>
            <div className="px-2 pb-3">
              {upcoming.length > 0 ? (
                upcoming.map((u) => (
                  <div key={u.id} className="flex items-center gap-3 rounded-cue px-2 py-2 transition-colors hover:bg-white/[0.03]">
                    <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-cue border border-white/[0.06] text-white/45"><Calendar size={14} /></span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm text-white/85">{u.name}</div>
                      <div className="flex items-center gap-1 text-xs text-white/40"><Clock size={11} /> {fmtWhen(sessionStart(u))}</div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="px-2 py-4 text-center">
                  <p className="text-sm text-white/45">Nothing scheduled yet.</p>
                  <Link href="/dashboard/schedule" className="mt-1 inline-flex items-center gap-1 text-[13px] text-cue-lime transition-colors hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">
                    Plan your next session <ArrowRight size={13} />
                  </Link>
                </div>
              )}
            </div>
          </motion.div>
        </div>
      </section>

      {/* ── BODY ──────────────────────────────────────────────────────── */}
      <div className="mx-auto max-w-[1320px] space-y-12 px-8 py-10">
        {/* Recent studios / activation checklist / loading skeleton */}
        {loading && studios.length === 0 ? (
          <section aria-busy="true" aria-label="Loading your studios">
            <div className="mb-4 h-6 w-56 animate-pulse rounded bg-cue-raised" />
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-44 animate-pulse rounded-cue-lg border border-white/[0.06] bg-cue-surface" />
              ))}
            </div>
          </section>
        ) : isNew ? (
          <ActivationChecklist run={run} />
        ) : (
          <Section title="Pick up where you left off" cta="All studios" href="/dashboard/projects">
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {recent.map((p, i) => {
                const hue = coverHue(p.id);
                return (
                  <motion.div
                    key={p.id}
                    initial={run ? { opacity: 0, y: 8 } : false}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, delay: i * 0.04, ease: EASE }}
                  >
                    <Link
                      href={`/dashboard/projects/${p.id}`}
                      className="group block overflow-hidden rounded-cue-lg border border-white/[0.08] bg-cue-surface transition-colors hover:border-cue-lime/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
                    >
                      <div
                        className="relative aspect-[16/9]"
                        style={{ background: `radial-gradient(120% 120% at 20% 0%, hsl(${hue} 45% 22% / 0.9), hsl(${hue} 30% 10%) 70%)` }}
                      >
                        <span className="absolute bottom-2 left-3 font-display text-4xl font-semibold text-white/[0.12]">
                          {p.name.charAt(0).toUpperCase()}
                        </span>
                      </div>
                      <div className="p-3.5">
                        <div className="truncate text-sm font-medium text-cue-text">{p.name}</div>
                        <div className="mt-1 text-xs text-cue-muted">
                          {p.recordingCount > 0
                            ? `${p.recordingCount} recording${p.recordingCount !== 1 ? 's' : ''}`
                            : 'Empty'}
                          {' · '}{fmtDate(p.lastViewedAt || p.createdAt)}
                        </div>
                      </div>
                    </Link>
                  </motion.div>
                );
              })}
            </div>
          </Section>
        )}

        {/* Grow teaser — honestly labeled as a preview of what's coming */}
        <Link
          href="/dashboard/grow"
          className="group relative flex flex-col justify-between overflow-hidden rounded-cue-xl border border-cue-lime/20 bg-cue-surface p-5 transition-colors hover:border-cue-lime/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
        >
          <div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-cue-lime/[0.07] blur-3xl transition-all duration-500 group-hover:bg-cue-lime/[0.12]" />
          <div className="relative">
            <div className="flex items-center justify-between">
              <span className="grid h-10 w-10 place-items-center rounded-cue border border-cue-lime/25 bg-cue-lime/[0.06] text-cue-lime"><Sprout size={18} /></span>
              <span className="rounded-full border border-cue-lime/30 bg-cue-lime/10 px-2 py-0.5 font-cockpit text-[10px] font-medium uppercase tracking-wider text-cue-lime">Preview · coming soon</span>
            </div>
            <h2 className="mt-4 font-display text-xl font-medium tracking-tight text-cue-text">Grow on autopilot</h2>
            <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-cue-muted">
              AI workers that clip your recordings, draft posts, and reply to comments — you approve. In the works; see the preview.
            </p>
          </div>
          <span className="relative mt-5 inline-flex items-center gap-1.5 font-cockpit text-[12px] font-medium text-cue-lime">
            See the preview <ArrowUpRight size={14} className="transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </span>
        </Link>

        {/* What's coming — honest roadmap grid, no fake "Pro" upsell */}
        <Section title="What’s coming" cta="See the preview" sub="Turn one recording into a week of content." href="/dashboard/grow">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {COMING_SOON.map((t, i) => {
              const Icon = t.icon;
              return (
                <motion.div
                  key={t.title}
                  initial={run ? { opacity: 0, y: 8 } : false}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, delay: i * 0.04, ease: EASE }}
                >
                  <Link
                    href="/dashboard/grow"
                    className="group relative block overflow-hidden rounded-cue-lg border border-white/[0.08] bg-cue-surface p-5 text-left transition-colors hover:border-cue-lime/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
                  >
                    <div className="pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full bg-cue-lime/0 blur-2xl transition-all duration-500 group-hover:bg-cue-lime/10" />
                    <div className="relative flex items-start justify-between">
                      <span className="grid h-10 w-10 place-items-center rounded-cue border border-cue-lime/25 bg-cue-lime/[0.06] text-cue-lime"><Icon size={18} strokeWidth={1.75} /></span>
                      <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 font-cockpit text-[10px] font-medium uppercase tracking-wider text-cue-muted">Coming soon</span>
                    </div>
                    <h3 className="relative mt-3.5 font-display text-base font-medium tracking-tight text-cue-text">{t.title}</h3>
                    <p className="relative mt-1 text-xs leading-relaxed text-cue-muted">{t.desc}</p>
                  </Link>
                </motion.div>
              );
            })}
          </div>
        </Section>
      </div>
    </DashboardShell>
  );
}

/** First-run hero: three concrete steps instead of a fake feed. */
function ActivationChecklist({ run }: { run: boolean }) {
  const steps: { icon: LucideIcon; title: string; desc: string; href: string; cta: string; soon?: boolean }[] = [
    { icon: Video, title: 'Record your first take', desc: 'No setup, no forms — camera on and go. Everything records locally in studio quality.', href: '/dashboard/projects/new', cta: 'Start recording' },
    { icon: Users, title: 'Invite a guest', desc: 'Schedule a session and share one link — guests join from the browser, nothing to install.', href: '/dashboard/schedule', cta: 'Schedule a session' },
    { icon: Clapperboard, title: 'Let AI cut the clips', desc: 'Magic Clips will turn your recording into short-form posts. In the works — preview it now.', href: '/dashboard/grow', cta: 'See the preview', soon: true },
  ];
  return (
    <section aria-label="Getting started">
      <div className="mb-4">
        <h2 className="font-display text-xl font-medium tracking-tight text-cue-text">Three steps to your first clip-worthy recording</h2>
        <p className="mt-1 text-sm text-cue-muted">Your studio is empty — here’s the fastest path to something worth sharing.</p>
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {steps.map((s, i) => {
          const Icon = s.icon;
          return (
            <motion.div
              key={s.title}
              initial={run ? { opacity: 0, y: 10 } : false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: i * 0.07, ease: EASE }}
              className="flex flex-col rounded-cue-xl border border-white/[0.08] bg-cue-surface p-5"
            >
              <div className="flex items-start justify-between">
                <span className="grid h-10 w-10 place-items-center rounded-cue border border-cue-lime/25 bg-cue-lime/[0.08] text-cue-lime"><Icon size={18} strokeWidth={1.75} /></span>
                <span className="font-cockpit text-[11px] tabular-nums text-cue-faint">{i + 1} / 3</span>
              </div>
              <h3 className="mt-3.5 font-display text-base font-medium tracking-tight text-cue-text">{s.title}</h3>
              <p className="mt-1 flex-1 text-sm leading-relaxed text-cue-muted">{s.desc}</p>
              <Link
                href={s.href}
                className={`mt-4 inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-sm font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40 ${
                  i === 0
                    ? 'bg-cue-lime text-cue-bg hover:brightness-105'
                    : 'border border-white/15 text-cue-text hover:bg-white/5'
                }`}
              >
                {s.cta}{s.soon && <span className="ml-1 font-cockpit text-[10px] uppercase tracking-wider text-cue-muted">· preview</span>}
              </Link>
            </motion.div>
          );
        })}
      </div>
    </section>
  );
}
