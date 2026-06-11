'use client';

import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { useQuery } from '@apollo/client/react';
import { CalendarPlus, Video, Upload, Scissors, Mic, ChevronRight, Mic2, User, Users, Copy, FolderPlus, type LucideIcon } from 'lucide-react';
import { DashboardShell, Badge } from '@/components/cue';
import { useProject } from '@/contexts/ProjectContext';
import { useSession } from '@/contexts/SessionContext';
import { useToast } from '@/contexts/ToastContext';
import { GET_PROJECTS } from '@/lib/graphql/projects';
import { logger } from '@/lib/logger';

const EASE = [0.22, 0.61, 0.36, 1] as const;

// Templates pre-name a project so repeat creators skip the blank canvas.
const TEMPLATES: { id: string; icon: LucideIcon; title: string; name: string }[] = [
  { id: 'podcast', icon: Mic2, title: 'Podcast', name: 'New podcast episode' },
  { id: 'solo', icon: User, title: 'Solo video', name: 'New solo recording' },
  { id: 'interview', icon: Users, title: 'Interview', name: 'New interview' },
];

interface ProjectListItem { id: string; name: string; description?: string }

export default function NewProjectPage() {
  const router = useRouter();
  const { setSessionModalOpen, setUploadModalOpen } = useProject();
  const { createQuickSession, createProject } = useSession();
  const { showToast } = useToast();
  const [isStartingRecording, setIsStartingRecording] = useState(false);
  const [busy, setBusy] = useState(false);

  const { data: projectsData } = useQuery<{ projects: ProjectListItem[] }>(GET_PROJECTS, {
    variables: { sortBy: 'lastCreated' },
    fetchPolicy: 'cache-and-network',
  });
  const lastProject = projectsData?.projects?.[0] ?? null;

  // "Record now" — project-first: create the durable Project, then a recording
  // under it, then jump straight into the studio. No form for the common case.
  const handleRecordNow = async () => {
    if (isStartingRecording) return;
    setIsStartingRecording(true);
    try {
      const projectId = await createProject();
      const session = await createQuickSession(undefined, projectId);
      router.push(`/studio/setup/${session.id}`);
    } catch (err) {
      logger.error('Failed to start recording:', err);
      showToast('error', 'Could not start recording');
      setIsStartingRecording(false);
    }
  };

  // Create a standalone project (no session) and open it — the decoupled path.
  const openNewProject = async (name?: string, description?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const id = await createProject(name, description);
      router.push(`/dashboard/projects/${id}`);
    } catch (err) {
      logger.error('Failed to create project:', err);
      showToast('error', 'Could not create project');
      setBusy(false);
    }
  };

  const handleDuplicateLast = () => {
    if (!lastProject) return;
    const base = lastProject.name.replace(/ \(copy\)$/i, '');
    openNewProject(`${base} (copy)`, lastProject.description);
  };

  const actions: { icon: LucideIcon; title: string; description: string; onClick: () => void; isPro?: boolean }[] = [
    { icon: CalendarPlus, title: 'Plan', description: 'Schedule and invite guests.', onClick: () => setSessionModalOpen(true) },
    { icon: Video, title: 'Record', description: 'Record or live stream.', onClick: handleRecordNow },
    { icon: Upload, title: 'Upload', description: 'Edit and transcribe files.', onClick: () => setUploadModalOpen(true) },
    { icon: Scissors, title: 'Edit', description: 'Create clips and episodes.', onClick: () => router.push('/editor') },
    { icon: Mic, title: 'AI Voice', description: 'Convert text to speech.', onClick: () => {}, isPro: true },
  ];

  return (
    <DashboardShell title="New project">
      {/* breadcrumb */}
      <div className="mb-10 flex items-center gap-1.5 text-sm text-cue-muted">
        <button onClick={() => router.push('/dashboard/projects')} className="transition-colors hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">Projects</button>
        <ChevronRight size={14} className="text-cue-faint" />
        <span className="text-cue-text">Untitled</span>
      </div>

      {/* centered start-creating */}
      <div className="flex min-h-[calc(100vh-16rem)] items-center justify-center">
        <div className="w-full max-w-4xl">
          <div className="mb-10 text-center">
            <span className="grid mx-auto h-16 w-16 place-items-center rounded-cue-xl border border-cue-lime/25 bg-cue-lime/[0.06] text-cue-lime">
              <Video size={28} strokeWidth={1.5} />
            </span>
            <h1 className="mt-6 font-display text-3xl font-medium tracking-tight text-cue-text">Start creating</h1>
            <p className="mt-2 text-sm text-cue-muted">Record something, dive into editing, or upload files to use here.</p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {actions.map((action, index) => {
              const Icon = action.icon;
              return (
                <motion.button
                  key={action.title}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3, delay: index * 0.06, ease: EASE }}
                  whileHover={{ y: -4 }}
                  onClick={action.onClick}
                  className="group relative overflow-hidden rounded-cue-lg border border-white/[0.08] bg-cue-surface p-5 text-left transition-colors hover:border-cue-lime/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
                >
                  <div className="pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full bg-cue-lime/0 blur-2xl transition-all duration-500 group-hover:bg-cue-lime/10" />
                  <span className="relative grid h-11 w-11 place-items-center rounded-cue border border-cue-lime/25 bg-cue-lime/[0.06] text-cue-lime">
                    <Icon size={20} strokeWidth={1.75} />
                  </span>
                  <h3 className="relative mt-4 font-display text-base font-medium tracking-tight text-cue-text">{action.title}</h3>
                  <p className="relative mt-1 text-sm leading-relaxed text-cue-muted">{action.description}</p>
                  {action.isPro && <span className="absolute right-4 top-4"><Badge tone="lime">Pro</Badge></span>}
                </motion.button>
              );
            })}
          </div>

          {/* Start from a template — skips the blank canvas */}
          <div className="mt-10">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-medium uppercase tracking-wide text-cue-faint">Start from</span>
            </div>
            <div className="flex flex-wrap gap-3">
              {TEMPLATES.map((tpl) => {
                const Icon = tpl.icon;
                return (
                  <button
                    key={tpl.id}
                    disabled={busy}
                    onClick={() => openNewProject(tpl.name)}
                    className="group flex items-center gap-2.5 rounded-cue border border-white/[0.08] bg-cue-surface px-4 py-2.5 text-sm text-cue-muted transition-colors hover:border-cue-lime/30 hover:text-cue-text disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
                  >
                    <Icon size={16} className="text-cue-lime" strokeWidth={1.75} />
                    {tpl.title}
                  </button>
                );
              })}

              {lastProject && (
                <button
                  disabled={busy}
                  onClick={handleDuplicateLast}
                  className="group flex items-center gap-2.5 rounded-cue border border-white/[0.08] bg-cue-surface px-4 py-2.5 text-sm text-cue-muted transition-colors hover:border-cue-lime/30 hover:text-cue-text disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
                >
                  <Copy size={16} className="text-cue-lime" strokeWidth={1.75} />
                  Duplicate last
                </button>
              )}

              <button
                disabled={busy}
                onClick={() => openNewProject()}
                className="group flex items-center gap-2.5 rounded-cue border border-dashed border-white/15 px-4 py-2.5 text-sm text-cue-muted transition-colors hover:border-cue-lime/30 hover:text-cue-text disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
              >
                <FolderPlus size={16} strokeWidth={1.75} />
                Empty project
              </button>
            </div>
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
