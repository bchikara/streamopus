'use client';

import React, { createContext, useContext, useState, ReactNode } from 'react';
import type {
  Project,
  ProjectRecording,
  ProjectEdit,
  ProjectViewMode,
  ProjectSortBy,
  ProjectTab,
} from '@/types/project';

// Re-export so existing importers that pull from ProjectContext continue to work
export type {
  Project,
  ProjectTrack,
  ProjectRecording,
  ProjectEdit,
  ProjectViewMode,
  ProjectSortBy,
  ProjectTab,
} from '@/types/project';

interface ProjectContextType {
  currentProject: Project | null;
  setCurrentProject: (project: Project | null) => void;

  currentRecording: ProjectRecording | null;
  setCurrentRecording: (recording: ProjectRecording | null) => void;

  currentEdit: ProjectEdit | null;
  setCurrentEdit: (edit: ProjectEdit | null) => void;

  uploadModalOpen: boolean;
  setUploadModalOpen: (open: boolean) => void;

  exportModalOpen: boolean;
  setExportModalOpen: (open: boolean) => void;

  sessionModalOpen: boolean;
  setSessionModalOpen: (open: boolean) => void;

  shareModalOpen: boolean;
  setShareModalOpen: (open: boolean) => void;

  viewMode: ProjectViewMode;
  setViewMode: (mode: ProjectViewMode) => void;

  sortBy: ProjectSortBy;
  setSortBy: (sort: ProjectSortBy) => void;

  activeTab: ProjectTab;
  setActiveTab: (tab: ProjectTab) => void;
}

const ProjectContext = createContext<ProjectContextType | undefined>(undefined);

export function ProjectProvider({ children }: { children: ReactNode }) {
  const [currentProject, setCurrentProject] = useState<Project | null>(null);
  const [currentRecording, setCurrentRecording] = useState<ProjectRecording | null>(null);
  const [currentEdit, setCurrentEdit] = useState<ProjectEdit | null>(null);

  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);

  // List is the default: a studio library is homogeneous content, which NN/g
  // shows is more scannable as a vertical list than a card grid. Grid is opt-in.
  const [viewMode, setViewMode] = useState<ProjectViewMode>('list');
  const [sortBy, setSortBy] = useState<ProjectSortBy>('lastCreated');
  const [activeTab, setActiveTab] = useState<ProjectTab>('recordings');

  const value = {
    currentProject,
    setCurrentProject,
    currentRecording,
    setCurrentRecording,
    currentEdit,
    setCurrentEdit,
    uploadModalOpen,
    setUploadModalOpen,
    exportModalOpen,
    setExportModalOpen,
    sessionModalOpen,
    setSessionModalOpen,
    shareModalOpen,
    setShareModalOpen,
    viewMode,
    setViewMode,
    sortBy,
    setSortBy,
    activeTab,
    setActiveTab,
  };

  return (
    <ProjectContext.Provider value={value}>
      {children}
    </ProjectContext.Provider>
  );
}

export function useProject() {
  const context = useContext(ProjectContext);
  if (context === undefined) {
    throw new Error('useProject must be used within a ProjectProvider');
  }
  return context;
}
