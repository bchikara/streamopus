'use client';

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { useQuery } from '@apollo/client/react';
import { CalendarPlus, Video, Upload, ChevronRight, ChevronDown, Mic2, User, Users, Copy, FolderPlus, type LucideIcon } from 'lucide-react';
import { DashboardShell } from '@/components/cue';
import { useSession } from '@/contexts/SessionContext';
import { useToast } from '@/contexts/ToastContext';
import { GET_PROJECTS } from '@/lib/graphql/projects';
import { logger } from '@/lib/logger';
import UploadModal from '@/components/modals/UploadModal';
import CreateSessionModal from '@/components/CreateSessionModal';

const EASE = [0.22, 0.61, 0.36, 1] as const;

// Templates pre-name a studio so repeat creators skip the blank canvas.
const TEMPLATES: { id: string; icon: LucideIcon; title: string; name: string }[] = [
  { id: 'podcast', icon: Mic2, title: 'Podcast', name: 'New podcast episode' },
  { id: 'solo', icon: User, title: 'Solo video', name: 'New solo recording' },
  { id: 'interview', icon: Users, title: 'Interview', name: 'New interview' },
];

interface ProjectListItem { id: string; name: string; description?: string; recordingCount?: number }

export default function NewProjectPage() {
  const router = useRouter();
  const {
    createQuickSession, createProject,
    setProjectIdForSession, setCreateSessionModalOpen, createSessionModalOpen,
  } = useSession();
  const { showToast } = useToast();
  const [isStartingRecording, setIsStartingRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);

  const { data: projectsData } = useQuery<{ projects: ProjectListItem[] }>(GET_PROJECTS, {
    variables: { sortBy: 'lastCreated' },
    fetchPolicy: 'cache-and-network',
  });
  // Only offer "Duplicate last" when the most recent studio has real content —
  // duplicating an empty "Untitled" is noise, not a useful shortcut.
  const lastProject = projectsData?.projects?.find((p) => (p.recordingCount ?? 0) > 0) ?? null;

  // The hero action. Studio-first: create the durable Studio, then a recording
  // under it, then jump straight into the room. No form for the common case.
  const handleRecordNow = async () => {
    if (isStartingRecording) return;
    setIsStartingRecording(true);
    try {
      // Single create: createQuickSession (no existing project) makes the
      // session AND its studio in one step, linking them bidirectionally
      // (the studio carries this sessionId). Avoids the previous double
      // create-project, and the recording resolves projectId from the
      // session server-side (see finalizeRecordingQueue).
      const session = await createQuickSession();
      router.push(`/studio/${session.id}/lobby`);
    } catch (err) {
      logger.error('Failed to start recording:', err);
      showToast('error', 'Could not start recording');
      setIsStartingRecording(false);
    }
  };

  // Create a standalone studio and open it. Used by templates / duplicate where
  // the intent IS "make a studio now".
  const openNewStudio = async (opts?: { name?: string; description?: string }) => {
    if (busy) return;
    setBusy(true);
    try {
      const id = await createProject(opts?.name, opts?.description);
      router.push(`/dashboard/projects/${id}`);
    } catch (err) {
      logger.error('Failed to create studio:', err);
      showToast('error', 'Could not create studio');
      setBusy(false);
    }
  };

  const handleDuplicateLast = () => {
    if (!lastProject) return;
    const base = lastProject.name.replace(/ \(copy\)$/i, '');
    openNewStudio({ name: `${base} (copy)`, description: lastProject.description });
  };

  // Create-on-submit: Upload/Schedule open the modal with NO studio yet. The
  // studio is created only when the user actually commits (uploads a file /
  // schedules), so cancelling never leaves an orphaned empty "Untitled".
  const ensureStudioForUpload = async () => createProject();

  // Secondary ways to start. Upload opens the modal locally (lazy create);
  // Schedule opens the session modal with no projectId — createSession creates
  // the studio on submit. Cancel = nothing created.
  const secondary: { icon: LucideIcon; title: string; onClick: () => void }[] = [
    { icon: Upload, title: 'Upload', onClick: () => setUploadOpen(true) },
    { icon: CalendarPlus, title: 'Schedule', onClick: () => { setProjectIdForSession(null); setCreateSessionModalOpen(true); } },
  ];

  return (
    <DashboardShell title="New studio">
      {/* breadcrumb */}
      <div className="mb-10 flex items-center gap-1.5 text-sm text-cue-muted">
        <button onClick={() => router.push('/dashboard/projects')} className="transition-colors hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">Studios</button>
        <ChevronRight size={14} className="text-cue-faint" />
        <span className="text-cue-text">New</span>
      </div>

      <div className="flex min-h-[calc(100vh-16rem)] items-center justify-center">
        <div className="w-full max-w-xl text-center">
          <h1 className="font-display text-3xl font-medium tracking-tight text-cue-text">Start creating</h1>
          <p className="mt-2 text-sm text-cue-muted">Hit record to jump straight in — or pick another way to start below.</p>

          {/* Hero: Record */}
          <motion.button
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: EASE }}
            whileHover={{ y: -3 }}
            onClick={handleRecordNow}
            disabled={isStartingRecording}
            className="group relative mx-auto mt-10 flex w-full max-w-sm items-center justify-center gap-3 overflow-hidden rounded-cue-xl border border-cue-lime/40 bg-cue-lime/[0.08] px-8 py-7 text-cue-text transition-colors hover:bg-cue-lime/[0.14] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
          >
            <span className="grid h-12 w-12 place-items-center rounded-full bg-cue-lime text-cue-bg">
              <Video size={24} strokeWidth={2} />
            </span>
            <span className="text-left">
              <span className="block font-display text-xl font-medium tracking-tight">
                {isStartingRecording ? 'Starting…' : 'Record'}
              </span>
              <span className="block text-sm text-cue-muted">Record or live stream now</span>
            </span>
          </motion.button>

          {/* Secondary actions — a grouped secondary-button tier, one emphasis
              level below the Record hero (PatternFly/Carbon: secondary buttons
              for multiple lower-emphasis actions, not loose text links). */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.3, delay: 0.15 }}
            className="mx-auto mt-7 flex max-w-sm items-center justify-center gap-2.5"
          >
            {secondary.map((s) => {
              const Icon = s.icon;
              return (
                <button
                  key={s.title}
                  onClick={s.onClick}
                  className="flex flex-1 items-center justify-center gap-2 rounded-cue border border-white/[0.10] bg-cue-surface px-3 py-2.5 text-sm text-cue-muted transition-colors hover:border-white/20 hover:bg-white/[0.06] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
                >
                  <Icon size={16} strokeWidth={1.75} />
                  {s.title}
                </button>
              );
            })}
          </motion.div>

          {/* Templates — behind a single progressive-disclosure affordance */}
          <div className="mt-10">
            <button
              onClick={() => setTemplatesOpen((o) => !o)}
              className="mx-auto flex items-center gap-1.5 text-sm text-cue-faint transition-colors hover:text-cue-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
            >
              Start from a template
              <ChevronDown size={15} className={`transition-transform ${templatesOpen ? 'rotate-180' : ''}`} />
            </button>

            <AnimatePresence initial={false}>
              {templatesOpen && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.25 }}
                >
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                    {TEMPLATES.map((tpl) => {
                      const Icon = tpl.icon;
                      return (
                        <button
                          key={tpl.id}
                          disabled={busy}
                          onClick={() => openNewStudio({ name: tpl.name })}
                          className="flex items-center gap-2.5 rounded-cue border border-white/[0.08] bg-cue-surface px-4 py-2.5 text-sm text-cue-muted transition-colors hover:border-cue-lime/30 hover:text-cue-text disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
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
                        className="flex items-center gap-2.5 rounded-cue border border-white/[0.08] bg-cue-surface px-4 py-2.5 text-sm text-cue-muted transition-colors hover:border-cue-lime/30 hover:text-cue-text disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
                      >
                        <Copy size={16} className="text-cue-lime" strokeWidth={1.75} />
                        Duplicate last
                      </button>
                    )}

                    <button
                      disabled={busy}
                      onClick={() => openNewStudio()}
                      className="flex items-center gap-2.5 rounded-cue border border-dashed border-white/15 px-4 py-2.5 text-sm text-cue-muted transition-colors hover:border-cue-lime/30 hover:text-cue-text disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
                    >
                      <FolderPlus size={16} strokeWidth={1.75} />
                      Empty studio
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* Create-on-submit modals. No studio exists yet — Upload creates it via
          ensureProjectId at submit; Schedule's createSession creates it on
          submit (projectIdForSession is null). Cancel leaves nothing behind. */}
      <UploadModal
        isOpen={uploadOpen}
        onClose={() => setUploadOpen(false)}
        ensureProjectId={ensureStudioForUpload}
        onUploaded={(projectId) => router.push(`/dashboard/projects/${projectId}`)}
      />
      <CreateSessionModal
        isOpen={createSessionModalOpen}
        onClose={() => setCreateSessionModalOpen(false)}
        onSuccess={(info) => router.push(info?.projectId ? `/dashboard/projects/${info.projectId}` : '/dashboard/projects')}
      />
    </DashboardShell>
  );
}
