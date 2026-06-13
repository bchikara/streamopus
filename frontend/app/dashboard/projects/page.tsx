'use client';

import { logger } from '@/lib/logger';

import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { useQuery } from '@apollo/client/react';
import { LayoutGrid, List, Plus, Video, MoreVertical, Clapperboard, ChevronDown, Check } from 'lucide-react';
import { DashboardShell, Card, Button } from '@/components/cue';
import { useProject } from '@/contexts/ProjectContext';
import { GET_PROJECTS } from '@/lib/graphql/projects';
import { useToast } from '@/contexts/ToastContext';
import { API_BASE_URL } from '@/lib/api-config';
import type { Project, ProjectSortBy } from '@/types/project';

// thumbnail is a relative stream path (/api/stream/thumbnail/:id) or a full URL.
function thumbUrl(thumbnail?: string | null): string | undefined {
  if (!thumbnail) return undefined;
  return thumbnail.startsWith('http') ? thumbnail : `${API_BASE_URL}${thumbnail}`;
}

// Deterministic cover for studios with no thumbnail: a hue derived from the id
// drives a subtle gradient, with the studio's initial overlaid. Gives every
// studio a distinct, scannable identity instead of an identical gray placeholder.
function studioCover(id: string, name: string): { gradient: string; glow: string; initial: string } {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  const hue2 = (hue + 38) % 360;
  return {
    // Diagonal base + a soft off-center radial glow so covers read crafted, not flat.
    gradient: `radial-gradient(120% 120% at 30% 20%, hsl(${hue} 55% 26%), transparent 60%), linear-gradient(135deg, hsl(${hue} 42% 18%), hsl(${hue2} 48% 10%))`,
    glow: `hsl(${hue} 55% 26%)`,
    initial: (name?.trim()?.[0] || 'S').toUpperCase(),
  };
}

// Bucket studios into time groups for a scannable, rhythmic list (NN/g: structure
// beats an undifferentiated stream). Returns ordered [label, projects] pairs.
function groupByTime(projects: Project[]): [string, Project[]][] {
  const now = Date.now();
  const day = 86400000;
  const buckets: Record<string, Project[]> = { Today: [], 'This week': [], Older: [] };
  for (const p of projects) {
    const t = new Date(p.lastViewedAt || p.createdAt).getTime();
    const age = now - t;
    const key = isNaN(t) ? 'Older' : age < day ? 'Today' : age < 7 * day ? 'This week' : 'Older';
    buckets[key].push(p);
  }
  return (['Today', 'This week', 'Older'] as const)
    .filter((k) => buckets[k].length > 0)
    .map((k) => [k, buckets[k]]);
}

const SORT_OPTIONS: { value: ProjectSortBy; label: string }[] = [
  { value: 'lastCreated', label: 'Last created' },
  { value: 'lastViewed', label: 'Last viewed' },
  { value: 'az', label: 'A – Z' },
  { value: 'za', label: 'Z – A' },
];

// Themed sort control — replaces the native <select> whose chevron spacing was
// uneven and whose open menu used the unstyleable OS popover.
function SortDropdown({ value, onChange }: { value: ProjectSortBy; onChange: (v: ProjectSortBy) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = SORT_OPTIONS.find((o) => o.value === value) ?? SORT_OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 rounded-cue border border-white/10 bg-white/[0.04] py-2 pl-3.5 pr-3 text-sm text-cue-text transition-colors hover:border-white/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/30"
      >
        <span>{current.label}</span>
        <ChevronDown size={15} className={`text-cue-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={{ duration: 0.15 }}
            className="absolute right-0 top-full z-50 mt-2 w-44 overflow-hidden rounded-cue-lg border border-white/10 bg-cue-overlay shadow-cue-panel"
          >
            <div className="p-1">
              {SORT_OPTIONS.map((opt) => {
                const active = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    onClick={() => { onChange(opt.value); setOpen(false); }}
                    className={`flex w-full items-center justify-between rounded-cue px-3 py-2 text-sm transition-colors ${
                      active ? 'bg-cue-lime/10 text-cue-lime' : 'text-cue-muted hover:bg-white/[0.06] hover:text-cue-text'
                    }`}
                  >
                    {opt.label}
                    {active && <Check size={15} />}
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// A single crafted studio row: glowing cover, status dot, meta, hover Record CTA.
function StudioRow({
  project, index, onOpen, formatDate,
}: {
  project: Project;
  index: number;
  onOpen: (p: Project) => void;
  formatDate: (s: string) => string;
}) {
  const cover = studioCover(project.id, project.name);
  const hasContent = project.recordingCount > 0 || project.editCount > 0;
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, delay: Math.min(index, 8) * 0.03 }}
    >
      <Card
        interactive
        onClick={() => onOpen(project)}
        className="group flex cursor-pointer items-center gap-4 px-4 py-3 hover:border-cue-lime/25"
      >
        {/* Cover — real thumbnail, else a glowing generated cover */}
        <div
          className="relative h-12 w-12 flex-shrink-0 overflow-hidden rounded-cue ring-1 ring-inset ring-white/10 transition-shadow group-hover:shadow-[0_0_0_1px_rgba(199,240,0,0.18)]"
          style={project.thumbnail ? undefined : { background: cover.gradient }}
        >
          {project.thumbnail ? (
            // eslint-disable-next-line @next/next/no-img-element -- keep native img
            <img src={thumbUrl(project.thumbnail)} alt={project.name} className="h-full w-full object-cover" />
          ) : (
            <span className="absolute inset-0 grid place-items-center font-display text-lg font-medium text-white/90">
              {cover.initial}
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <h3 className="truncate font-medium text-cue-text transition-colors group-hover:text-cue-lime">{project.name}</h3>
          <div className="mt-0.5 flex items-center gap-2 text-sm text-cue-muted">
            <span>{formatDate(project.lastViewedAt || project.createdAt)}</span>
            <span className="text-cue-faint">·</span>
            {hasContent ? (
              <span>
                {project.recordingCount > 0 && `${project.recordingCount} recording${project.recordingCount !== 1 ? 's' : ''}`}
                {project.recordingCount > 0 && project.editCount > 0 && ' · '}
                {project.editCount > 0 && `${project.editCount} edit${project.editCount !== 1 ? 's' : ''}`}
              </span>
            ) : (
              <span className="text-cue-faint">Empty</span>
            )}
          </div>
        </div>

        {/* Status dot — lime when there's content, hollow when empty */}
        <span
          className={`h-2 w-2 flex-shrink-0 rounded-full ${hasContent ? 'bg-cue-lime shadow-[0_0_8px_rgba(199,240,0,0.6)]' : 'border border-cue-faint'}`}
          aria-hidden
        />

        {/* Empty studios get a quiet Record affordance on hover */}
        {!hasContent && (
          <span className="hidden items-center gap-1.5 rounded-full border border-cue-lime/30 bg-cue-lime/[0.06] px-3 py-1.5 text-xs font-medium text-cue-lime opacity-0 transition-opacity group-hover:opacity-100 sm:inline-flex">
            <Video size={13} /> Record
          </span>
        )}

        <button
          onClick={(e) => { e.stopPropagation(); }}
          className="flex-shrink-0 rounded-cue p-2 text-cue-muted transition-colors hover:bg-white/10 hover:text-cue-text"
          aria-label="Studio options"
        >
          <MoreVertical size={18} />
        </button>
      </Card>
    </motion.div>
  );
}

// A single crafted studio grid card: glowing cover, watermark initial, status dot.
function StudioGridCard({
  project, index, onOpen, safeShortDate,
}: {
  project: Project;
  index: number;
  onOpen: (p: Project) => void;
  safeShortDate: (s?: string | null) => string;
}) {
  const cover = studioCover(project.id, project.name);
  const hasContent = project.recordingCount > 0 || project.editCount > 0;
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, delay: Math.min(index, 8) * 0.03 }}
    >
      <Card interactive onClick={() => onOpen(project)} className="group cursor-pointer overflow-hidden transition-all hover:border-cue-lime/25 hover:shadow-[0_0_0_1px_rgba(199,240,0,0.12),0_18px_40px_-24px_rgba(0,0,0,0.9)]">
        {/* Cover — real thumbnail, else a glowing generated cover */}
        <div
          className="relative h-36 overflow-hidden"
          style={project.thumbnail ? undefined : { background: cover.gradient }}
        >
          {project.thumbnail ? (
            // eslint-disable-next-line @next/next/no-img-element -- next/image would alter fixed-cover layout; keep native img
            <img src={thumbUrl(project.thumbnail)} alt={project.name} className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]" />
          ) : (
            <span className="absolute -bottom-4 right-2 select-none font-display text-[7rem] font-semibold leading-none text-white/10 transition-transform duration-500 group-hover:scale-105">
              {cover.initial}
            </span>
          )}

          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent" />

          {hasContent ? (
            <div className="absolute left-3 top-3 flex items-center gap-1 rounded-md bg-black/60 px-2 py-1 font-cockpit text-[11px] font-semibold text-white backdrop-blur-sm">
              <Video size={12} /> {project.recordingCount}
            </div>
          ) : (
            <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-cue-lime/30 bg-cue-lime/[0.08] px-2.5 py-1 text-[11px] font-medium text-cue-lime opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100">
              <Video size={12} /> Record
            </span>
          )}

          <span className="absolute bottom-3 right-3 font-cockpit text-[11px] font-medium text-white/70">
            {safeShortDate(project.lastViewedAt || project.createdAt)}
          </span>
        </div>

        {/* Info */}
        <div className="flex items-center gap-2 p-4">
          <div className="min-w-0 flex-1">
            <h3 className="mb-1 truncate font-medium text-cue-text transition-colors group-hover:text-cue-lime">{project.name}</h3>
            <div className="truncate text-xs text-cue-muted">
              {hasContent
                ? `${project.recordingCount} recording${project.recordingCount !== 1 ? 's' : ''} · ${project.editCount} edit${project.editCount !== 1 ? 's' : ''}`
                : 'Empty'}
            </div>
          </div>
          <span
            className={`h-2 w-2 flex-shrink-0 rounded-full ${hasContent ? 'bg-cue-lime shadow-[0_0_8px_rgba(199,240,0,0.6)]' : 'border border-cue-faint'}`}
            aria-hidden
          />
        </div>
      </Card>
    </motion.div>
  );
}

export default function ProjectsPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const {
    viewMode,
    setViewMode,
    sortBy,
    setSortBy,
    setCurrentProject,
  } = useProject();

  // Fetch projects with GraphQL
  const { data, loading, error } = useQuery<{ projects: Project[] }>(GET_PROJECTS, {
    variables: { sortBy },
    fetchPolicy: 'cache-and-network',
  });

  useEffect(() => {
    if (error) {
      logger.error('Projects fetch error:', error);
      // Don't show error for auth issues - errorLink handles logout
      const isAuthError = (error as { graphQLErrors?: Array<{ extensions?: { code?: string } }> }).graphQLErrors?.some(
        (err) => err.extensions?.code === 'UNAUTHENTICATED'
      );
      if (!isAuthError) {
        showToast('error', 'Failed to load studios');
      }
    }
  }, [error, showToast]);

  const projects: Project[] = data?.projects || [];

  // Short "Mon D" date that never renders "Invalid Date" — old studios stored a
  // time-only session.startTime (e.g. "16:00") which new Date() can't parse.
  const safeShortDate = (value?: string | null) => {
    if (!value) return '';
    const d = new Date(value);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return '';
    const now = new Date();
    const diffInMs = now.getTime() - date.getTime();
    const diffInHours = Math.floor(diffInMs / (1000 * 60 * 60));
    const diffInDays = Math.floor(diffInHours / 24);

    if (diffInHours < 1) {
      return 'Just now';
    } else if (diffInHours < 24) {
      return `${diffInHours} hours ago`;
    } else if (diffInDays < 7) {
      return `${diffInDays} ${diffInDays === 1 ? 'day' : 'days'} ago`;
    } else {
      return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }
  };

  const handleProjectClick = (project: Project) => {
    setCurrentProject(project);
    router.push(`/dashboard/projects/${project.id}`);
  };

  const headerAction = (
    <>
      {projects.length > 0 && (
        <>
          <SortDropdown value={sortBy} onChange={(v) => setSortBy(v)} />

          <div className="flex items-center gap-0.5 rounded-cue border border-white/10 bg-white/[0.04] p-0.5">
            <button
              onClick={() => setViewMode('list')}
              className={`rounded-[0.5rem] p-2 transition-colors ${viewMode === 'list' ? 'bg-white/10 text-cue-text' : 'text-cue-muted hover:text-cue-text'}`}
              aria-label="List view"
            >
              <List size={16} />
            </button>
            <button
              onClick={() => setViewMode('grid')}
              className={`rounded-[0.5rem] p-2 transition-colors ${viewMode === 'grid' ? 'bg-white/10 text-cue-text' : 'text-cue-muted hover:text-cue-text'}`}
              aria-label="Grid view"
            >
              <LayoutGrid size={16} />
            </button>
          </div>
        </>
      )}
      <Button size="sm" onClick={() => router.push('/dashboard/projects/new')}>
        <Plus size={16} /> New
      </Button>
    </>
  );

  return (
    <DashboardShell title="Studios" action={headerAction}>
      {loading ? (
        <div className="flex min-h-[calc(100vh-12rem)] items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-cue-lime" />
        </div>
      ) : projects.length > 0 ? (
        <>
          {/* Studios — grouped by time when date-sorted, flat under A–Z.
              Both grid and list share the same grouping for consistency. */}
          {(() => {
            const renderItems = (items: Project[]) =>
              viewMode === 'grid' ? (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {items.map((project, index) => (
                    <StudioGridCard key={project.id} project={project} index={index} onOpen={handleProjectClick} safeShortDate={safeShortDate} />
                  ))}
                </div>
              ) : (
                <div className="space-y-2">
                  {items.map((project, index) => (
                    <StudioRow key={project.id} project={project} index={index} onOpen={handleProjectClick} formatDate={formatDate} />
                  ))}
                </div>
              );

            const grouped = sortBy !== 'az' && sortBy !== 'za';
            return (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                {grouped
                  ? groupByTime(projects).map(([label, group]) => (
                      <div key={label} className="mb-8 last:mb-0">
                        <h2 className="mb-3 px-1 font-cockpit text-[11px] font-semibold uppercase tracking-wider text-cue-faint">{label}</h2>
                        {renderItems(group)}
                      </div>
                    ))
                  : renderItems(projects)}
              </motion.div>
            );
          })()}
        </>
      ) : (
        // Empty State
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="flex min-h-[calc(100vh-16rem)] flex-col items-center justify-center text-center"
        >
          <div className="mb-6 grid h-20 w-20 place-items-center rounded-full border border-cue-lime/25 bg-cue-lime/[0.06]">
            <Clapperboard size={34} className="text-cue-lime" strokeWidth={1.5} />
          </div>
          <h3 className="font-display text-2xl font-medium tracking-tight">No studios yet</h3>
          <p className="mt-2 max-w-md text-cue-muted">
            Create a studio to start recording, editing, and sharing your content.
          </p>
          <Button className="mt-6" onClick={() => router.push('/dashboard/projects/new')}>
            <Plus size={16} /> New studio
          </Button>
        </motion.div>
      )}
    </DashboardShell>
  );
}
