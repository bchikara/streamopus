'use client';

import React, { useEffect } from 'react';
import { motion } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { useQuery } from '@apollo/client/react';
import DashboardLayout from '@/components/dashboard/DashboardLayout';
import { useProject } from '@/contexts/ProjectContext';
import { GET_PROJECTS } from '@/lib/graphql/projects';
import { useToast } from '@/contexts/ToastContext';

interface Session {
  id: string;
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  invitees: any[];
}

interface Project {
  id: string;
  name: string;
  description?: string;
  thumbnail?: string;
  shareLink?: string;
  session?: Session;
  recordingCount: number;
  editCount: number;
  exportCount: number;
  createdAt: string;
  updatedAt: string;
  lastViewedAt?: string;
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
  const { data, loading, error } = useQuery<{ projects: any[] }>(GET_PROJECTS, {
    variables: { sortBy },
    fetchPolicy: 'cache-and-network',
  });

  useEffect(() => {
    if (error) {
      console.error('Projects fetch error:', error);
      // Don't show error for auth issues - errorLink handles logout
      const isAuthError = (error as any).graphQLErrors?.some(
        (err: any) => err.extensions?.code === 'UNAUTHENTICATED'
      );
      if (!isAuthError) {
        showToast('error', 'Failed to load projects');
      }
    }
  }, [error, showToast]);

  const projects: Project[] = data?.projects || [];

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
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
    setCurrentProject(project as any);
    router.push(`/dashboard/projects/${project.id}`);
  };

  return (
    <DashboardLayout>
      <div className="p-6 relative z-10">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-2xl font-bold text-white">Projects</h1>

          <div className="flex items-center gap-3">
            {/* Sort Dropdown */}
            {projects.length > 0 && (
              <div className="relative">
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as any)}
                  className="flex items-center gap-2 px-4 py-2 bg-white/5 border border-white/10 rounded-lg text-gray-300 text-sm hover:bg-white/10 transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-opus-purple-500/50 appearance-none pr-10"
                >
                  <option value="lastCreated" className="bg-opus-dark-800 text-white">Last created</option>
                  <option value="lastViewed" className="bg-opus-dark-800 text-white">Last viewed</option>
                  <option value="az" className="bg-opus-dark-800 text-white">A - Z</option>
                  <option value="za" className="bg-opus-dark-800 text-white">Z - A</option>
                </select>
                <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none">
                  <svg className="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </div>
              </div>
            )}

            {/* View Toggle */}
            {projects.length > 0 && (
              <div className="flex items-center gap-0.5 p-0.5 bg-white/5 border border-white/10 rounded-lg">
                <button
                  onClick={() => setViewMode('list')}
                  className={`p-2 rounded transition-all ${
                    viewMode === 'list' ? 'bg-white/10 text-white' : 'text-gray-400 hover:text-white'
                  }`}
                  aria-label="List view"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                  </svg>
                </button>
                <button
                  onClick={() => setViewMode('grid')}
                  className={`p-2 rounded transition-all ${
                    viewMode === 'grid' ? 'bg-white/10 text-white' : 'text-gray-400 hover:text-white'
                  }`}
                  aria-label="Grid view"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
                  </svg>
                </button>
              </div>
            )}

            {/* New Project Button */}
            <button
              onClick={() => router.push('/dashboard/projects/new')}
              className="btn-primary px-5 py-2 rounded-lg flex items-center gap-2 text-sm font-semibold"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              <span>New</span>
            </button>
          </div>
        </div>

        {/* Projects Grid/List */}
        {loading ? (
          <div className="flex items-center justify-center min-h-[calc(100vh-12rem)]">
            <div className="spinner" />
          </div>
        ) : projects.length > 0 ? (
          <>
            {/* Grid View */}
            {viewMode === 'grid' && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4"
              >
                {projects.map((project, index) => (
                  <motion.div
                    key={project.id}
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.3, delay: index * 0.05 }}
                    onClick={() => handleProjectClick(project)}
                    className="group glass-card rounded-xl overflow-hidden border border-white/10 hover:border-opus-purple-500/50 transition-all cursor-pointer"
                  >
                    {/* Thumbnail */}
                    <div className="relative h-44 bg-gradient-to-br from-opus-purple-600/20 to-opus-gold-500/20 overflow-hidden">
                      {project.thumbnail ? (
                        <img
                          src={project.thumbnail}
                          alt={project.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center">
                          <svg className="w-16 h-16 text-white/10" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                          </svg>
                        </div>
                      )}

                      {/* Recording Count Badge */}
                      {project.recordingCount > 0 && (
                        <div className="absolute top-3 left-3 flex items-center gap-1 px-2 py-1 bg-black/70 backdrop-blur-sm text-white text-xs font-semibold rounded">
                          <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                            <path d="M2 6a2 2 0 012-2h6a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V6zM14.553 7.106A1 1 0 0014 8v4a1 1 0 00.553.894l2 1A1 1 0 0018 13V7a1 1 0 00-1.447-.894l-2 1z" />
                          </svg>
                          <span>{project.recordingCount}</span>
                        </div>
                      )}

                      {/* Duration/Date Badge */}
                      <div className="absolute bottom-3 right-3 px-2 py-1 bg-black/70 backdrop-blur-sm text-white text-xs font-semibold rounded">
                        {project.session
                          ? new Date(project.session.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                          : new Date(project.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                        }
                      </div>
                    </div>

                    {/* Project Info */}
                    <div className="p-4">
                      <h3 className="text-white font-semibold text-base mb-1 truncate group-hover:text-opus-purple-300 transition-colors">
                        {project.name}
                      </h3>
                      <div className="flex items-center justify-between text-xs text-gray-400">
                        <span>
                          {project.recordingCount} Recording{project.recordingCount !== 1 ? 's' : ''} • {project.editCount} Edit{project.editCount !== 1 ? 's' : ''}
                        </span>
                      </div>
                    </div>
                  </motion.div>
                ))}
              </motion.div>
            )}

            {/* List View */}
            {viewMode === 'list' && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="space-y-2"
              >
                {projects.map((project, index) => (
                  <motion.div
                    key={project.id}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.3, delay: index * 0.05 }}
                    onClick={() => handleProjectClick(project)}
                    className="group flex items-center gap-4 p-4 glass-card rounded-xl border border-white/10 hover:border-opus-purple-500/50 transition-all cursor-pointer"
                  >
                    {/* Thumbnail */}
                    <div className="relative w-16 h-16 flex-shrink-0 rounded-lg bg-gradient-to-br from-opus-purple-600/20 to-opus-gold-500/20 overflow-hidden">
                      {project.thumbnail ? (
                        <img
                          src={project.thumbnail}
                          alt={project.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center">
                          <svg className="w-8 h-8 text-white/20" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                          </svg>
                        </div>
                      )}
                    </div>

                    {/* Project Info */}
                    <div className="flex-1 min-w-0">
                      <h3 className="text-white font-semibold text-base mb-1 truncate group-hover:text-opus-purple-300 transition-colors">
                        {project.name}
                      </h3>
                      <div className="text-sm text-gray-400">
                        {project.recordingCount} Recording{project.recordingCount !== 1 ? 's' : ''} • {project.editCount} Edit{project.editCount !== 1 ? 's' : ''}
                      </div>
                    </div>

                    {/* Metadata */}
                    <div className="flex items-center gap-6 text-sm text-gray-400">
                      <span>
                        {project.lastViewedAt ? `Last viewed ${formatDate(project.lastViewedAt)}` : formatDate(project.createdAt)}
                      </span>
                      <span className="text-gray-500">
                        {project.session
                          ? `Session: ${new Date(project.session.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} at ${project.session.startTime}`
                          : new Date(project.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                        }
                      </span>
                    </div>

                    {/* Menu Button */}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        // Add menu logic here
                      }}
                      className="flex-shrink-0 p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-lg transition-all"
                      aria-label="Project options"
                    >
                      <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                        <path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z" />
                      </svg>
                    </button>
                  </motion.div>
                ))}
              </motion.div>
            )}
          </>
        ) : (
          // Empty State
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="flex flex-col items-center justify-center min-h-[calc(100vh-12rem)]"
          >
            <div className="w-20 h-20 rounded-full bg-gradient-to-br from-opus-purple-600/20 to-opus-gold-500/20 flex items-center justify-center mb-6 border border-white/10">
              <svg className="w-10 h-10 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
              </svg>
            </div>
            <h3 className="text-2xl font-bold text-white mb-2">No projects yet</h3>
            <p className="text-gray-400 text-center max-w-md">
              Create a new project or schedule a session to start recording, editing, and sharing your content
            </p>
          </motion.div>
        )}
      </div>
    </DashboardLayout>
  );
}
