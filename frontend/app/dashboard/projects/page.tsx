'use client';

import { logger } from '@/lib/logger';

import React, { useEffect } from 'react';
import { motion } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { useQuery } from '@apollo/client/react';
import { LayoutGrid, List, Plus, Video, MoreVertical, FolderOpen } from 'lucide-react';
import { DashboardShell, Card, Select, Button } from '@/components/cue';
import { useProject } from '@/contexts/ProjectContext';
import { GET_PROJECTS } from '@/lib/graphql/projects';
import { useToast } from '@/contexts/ToastContext';
import type { Project, ProjectSortBy } from '@/types/project';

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
          <Select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as ProjectSortBy)}
            className="w-auto py-2"
          >
            <option value="lastCreated">Last created</option>
            <option value="lastViewed">Last viewed</option>
            <option value="az">A - Z</option>
            <option value="za">Z - A</option>
          </Select>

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
          {/* Grid View */}
          {viewMode === 'grid' && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
            >
              {projects.map((project, index) => (
                <motion.div
                  key={project.id}
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3, delay: index * 0.05 }}
                >
                  <Card interactive onClick={() => handleProjectClick(project)} className="group cursor-pointer overflow-hidden">
                    {/* Thumbnail */}
                    <div className="relative h-44 overflow-hidden bg-gradient-to-br from-cue-raised to-cue-surface">
                      {project.thumbnail ? (
                        // eslint-disable-next-line @next/next/no-img-element -- next/image would alter fixed-cover layout; keep native img
                        <img src={project.thumbnail} alt={project.name} className="h-full w-full object-cover" />
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center">
                          <Video size={40} className="text-white/10" strokeWidth={1} />
                        </div>
                      )}

                      {project.recordingCount > 0 && (
                        <div className="absolute left-3 top-3 flex items-center gap-1 rounded-md bg-black/70 px-2 py-1 font-cockpit text-[11px] font-semibold text-white backdrop-blur-sm">
                          <Video size={12} /> {project.recordingCount}
                        </div>
                      )}

                      <div className="absolute bottom-3 right-3 rounded-md bg-black/70 px-2 py-1 font-cockpit text-[11px] font-semibold text-white backdrop-blur-sm">
                        {safeShortDate(project.createdAt)}
                      </div>
                    </div>

                    {/* Info */}
                    <div className="p-4">
                      <h3 className="mb-1 truncate font-medium text-cue-text transition-colors group-hover:text-cue-lime">{project.name}</h3>
                      <div className="text-xs text-cue-muted">
                        {project.recordingCount} Recording{project.recordingCount !== 1 ? 's' : ''} • {project.editCount} Edit{project.editCount !== 1 ? 's' : ''}
                      </div>
                    </div>
                  </Card>
                </motion.div>
              ))}
            </motion.div>
          )}

          {/* List View */}
          {viewMode === 'list' && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-2">
              {projects.map((project, index) => (
                <motion.div
                  key={project.id}
                  initial={{ opacity: 0, x: -16 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.3, delay: index * 0.05 }}
                >
                  <Card interactive onClick={() => handleProjectClick(project)} className="group flex cursor-pointer items-center gap-4 p-4">
                    <div className="relative h-16 w-16 flex-shrink-0 overflow-hidden rounded-cue bg-gradient-to-br from-cue-raised to-cue-surface">
                      {project.thumbnail ? (
                        // eslint-disable-next-line @next/next/no-img-element -- keep native img
                        <img src={project.thumbnail} alt={project.name} className="h-full w-full object-cover" />
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center">
                          <Video size={28} className="text-white/20" strokeWidth={1.5} />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <h3 className="mb-1 truncate font-medium text-cue-text transition-colors group-hover:text-cue-lime">{project.name}</h3>
                      <div className="text-sm text-cue-muted">
                        {project.recordingCount} Recording{project.recordingCount !== 1 ? 's' : ''} • {project.editCount} Edit{project.editCount !== 1 ? 's' : ''}
                      </div>
                    </div>

                    <div className="hidden items-center gap-6 text-sm text-cue-muted md:flex">
                      <span>{project.lastViewedAt ? `Last viewed ${formatDate(project.lastViewedAt)}` : formatDate(project.createdAt)}</span>
                    </div>

                    <button
                      onClick={(e) => { e.stopPropagation(); }}
                      className="flex-shrink-0 rounded-cue p-2 text-cue-muted transition-colors hover:bg-white/10 hover:text-cue-text"
                      aria-label="Studio options"
                    >
                      <MoreVertical size={18} />
                    </button>
                  </Card>
                </motion.div>
              ))}
            </motion.div>
          )}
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
            <FolderOpen size={34} className="text-cue-lime" strokeWidth={1.5} />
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
