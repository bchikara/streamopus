'use client';

import React, { useState } from 'react';
import { X, Search, Plus, Folder } from 'lucide-react';
import { useQuery } from '@apollo/client/react';
import { GET_PROJECTS } from '@/lib/graphql/projects';

interface MoveToProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  recordingId: string;
  recordingName: string;
  currentProjectId: string;
  onMoveToProject: (projectId: string) => void;
}

// Shape of the project records returned by GET_PROJECTS / used in this modal
interface MoveTargetProject {
  id: string;
  name: string;
  recordingCount: number;
}

export default function MoveToProjectModal({
  isOpen,
  onClose,
  currentProjectId,
  onMoveToProject,
}: MoveToProjectModalProps) {
  const [searchQuery, setSearchQuery] = useState('');

  // Fetch all projects
  const { data } = useQuery<{ projects: MoveTargetProject[] }>(GET_PROJECTS, {
    fetchPolicy: 'cache-and-network',
  });

  const projects = data?.projects || [];

  // Filter projects (exclude current project and apply search)
  const filteredProjects = projects
    .filter((p) => p.id !== currentProjectId)
    .filter((p) =>
      p.name.toLowerCase().includes(searchQuery.toLowerCase())
    );

  const handleProjectClick = (projectId: string) => {
    onMoveToProject(projectId);
    onClose();
  };

  return (
    <>
      {isOpen && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center"
            onClick={onClose}
          >
            {/* Modal */}
            <div
              className="w-full max-w-md bg-gray-900/95 backdrop-blur-xl border border-white/10 rounded-2xl shadow-2xl mx-4"
              onClick={(e) => e.stopPropagation()}
            >
            {/* Header */}
            <div className="flex items-center justify-between p-6 border-b border-white/10">
              <h2 className="text-xl font-bold text-white">Move to project</h2>
              <button
                onClick={onClose}
                className="p-1.5 text-gray-400 hover:text-white hover:bg-white/10 rounded-lg transition-all"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Search Bar */}
            <div className="p-4 border-b border-white/10">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  type="text"
                  placeholder="Search projects"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 bg-white/5 border border-white/10 rounded-lg text-white placeholder-gray-400 focus:outline-none focus:border-opus-purple-500 transition-colors"
                />
              </div>
            </div>

            {/* Project List */}
            <div className="max-h-[400px] overflow-y-auto">
              {/* New Project Option */}
              <button
                onClick={() => {
                  
                }}
                className="w-full flex items-center gap-3 px-6 py-4 hover:bg-white/5 transition-colors border-b border-white/10"
              >
                <div className="w-10 h-10 flex items-center justify-center rounded-lg bg-opus-purple-500/20 border border-opus-purple-500/30">
                  <Plus className="w-5 h-5 text-opus-purple-400" />
                </div>
                <span className="text-white font-medium">New project</span>
              </button>

              {/* Projects List */}
              {filteredProjects.length > 0 ? (
                filteredProjects.map((project) => (
                  <button
                    key={project.id}
                    onClick={() => handleProjectClick(project.id)}
                    className="w-full flex items-center gap-3 px-6 py-4 hover:bg-white/5 transition-colors group"
                  >
                    <div className="w-10 h-10 flex items-center justify-center rounded-lg bg-white/5 border border-white/10 group-hover:border-opus-purple-500/50 transition-colors">
                      <Folder className="w-5 h-5 text-gray-400 group-hover:text-opus-purple-400 transition-colors" />
                    </div>
                    <div className="flex-1 text-left">
                      <div className="text-white font-medium">{project.name}</div>
                      <div className="text-sm text-gray-400">
                        {project.recordingCount} recording{project.recordingCount !== 1 ? 's' : ''}
                      </div>
                    </div>
                  </button>
                ))
              ) : (
                <div className="px-6 py-12 text-center text-gray-400">
                  {searchQuery ? 'No projects found' : 'No other projects available'}
                </div>
              )}
            </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}
