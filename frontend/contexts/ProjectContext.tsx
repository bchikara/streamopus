'use client';

import React, { createContext, useContext, useState, ReactNode } from 'react';

interface Track {
  id: string;
  name: string;
  type: 'audio' | 'video';
  url: string;
  duration: number;
  speakerName?: string;
  status: 'processing' | 'ready' | 'error';
  targetLanguage?: string; // For translation tracks - target language code
  voiceId?: string; // For translation tracks - voice ID used for TTS
}

interface Recording {
  id: string;
  projectId: string;
  name: string;
  duration: number;
  thumbnail?: string;
  tracks: Track[];
  transcript?: string;
  status: 'processing' | 'ready' | 'error';
  createdAt: string;
  updatedAt: string;
}

interface Edit {
  id: string;
  projectId: string;
  recordingId: string;
  name: string;
  timeline: string;
  thumbnail?: string;
  duration: number;
  createdAt: string;
  updatedAt: string;
}

interface Project {
  id: string;
  name: string;
  description?: string;
  thumbnail?: string;
  shareLink?: string;
  recordings: Recording[];
  edits: Edit[];
  exports: any[];
  recordingCount: number;
  editCount: number;
  exportCount: number;
  createdAt: string;
  updatedAt: string;
  lastViewedAt?: string;
}

interface ProjectContextType {
  // Current project
  currentProject: Project | null;
  setCurrentProject: (project: Project | null) => void;

  // Current recording (for editor)
  currentRecording: Recording | null;
  setCurrentRecording: (recording: Recording | null) => void;

  // Current edit (for editor)
  currentEdit: Edit | null;
  setCurrentEdit: (edit: Edit | null) => void;

  // Modal states
  uploadModalOpen: boolean;
  setUploadModalOpen: (open: boolean) => void;

  exportModalOpen: boolean;
  setExportModalOpen: (open: boolean) => void;

  sessionModalOpen: boolean;
  setSessionModalOpen: (open: boolean) => void;

  shareModalOpen: boolean;
  setShareModalOpen: (open: boolean) => void;

  // View mode
  viewMode: 'grid' | 'list';
  setViewMode: (mode: 'grid' | 'list') => void;

  // Sort
  sortBy: 'lastViewed' | 'lastCreated' | 'az' | 'za';
  setSortBy: (sort: 'lastViewed' | 'lastCreated' | 'az' | 'za') => void;

  // Active tab
  activeTab: 'recordings' | 'made-for-you' | 'edits' | 'exports';
  setActiveTab: (tab: 'recordings' | 'made-for-you' | 'edits' | 'exports') => void;
}

const ProjectContext = createContext<ProjectContextType | undefined>(undefined);

export function ProjectProvider({ children }: { children: ReactNode }) {
  const [currentProject, setCurrentProject] = useState<Project | null>(null);
  const [currentRecording, setCurrentRecording] = useState<Recording | null>(null);
  const [currentEdit, setCurrentEdit] = useState<Edit | null>(null);

  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);

  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [sortBy, setSortBy] = useState<'lastViewed' | 'lastCreated' | 'az' | 'za'>('lastCreated');
  const [activeTab, setActiveTab] = useState<'recordings' | 'made-for-you' | 'edits' | 'exports'>('recordings');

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
