'use client';

import { logger } from '@/lib/logger';

import React, { useEffect, useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter, useParams } from 'next/navigation';
import DashboardLayout from '@/components/dashboard/DashboardLayout';
import UploadModal from '@/components/modals/UploadModal';
import AIVoiceModal from '@/components/modals/AIVoiceModal';
import AITranslateModal from '@/components/modals/AITranslateModal';
import ShareDropdown from '@/components/dropdowns/ShareDropdown';
import CreateDropdown from '@/components/dropdowns/CreateDropdown';
import ProjectMenuDropdown from '@/components/dropdowns/ProjectMenuDropdown';
import RecordingDropdownMenu from '@/components/dropdowns/RecordingDropdownMenu';
import RecordingShareModal from '@/components/modals/RecordingShareModal';
import CreateSessionModal from '@/components/CreateSessionModal';
import MinimalMediaPlayer from '@/components/player/MinimalMediaPlayer';
import { useProject } from '@/contexts/ProjectContext';
import { useSession } from '@/contexts/SessionContext';
import { useToast } from '@/contexts/ToastContext';
import { RecordingWithTranscript } from './RecordingWithTranscript';
import type { Transcript } from '@/components/transcript/TranscriptViewer';
import { StartCreatingEmptyState } from './StartCreatingEmptyState';
import { useProjectDetail } from './useProjectDetail';
import type { ProjectTab } from '@/types/project';

interface DetailTrack {
  id: string;
  name: string;
  type: string;
  url?: string;
  duration?: number;
  speakerName?: string;
  status?: string;
  hidden?: boolean;
  targetLanguage?: string;
  voiceId?: string;
  waveformData?: unknown;
  thumbnail?: string;
  resolution?: string;
}

interface DetailRecording {
  id: string;
  projectId: string;
  name: string;
  duration: number;
  thumbnail?: string;
  status?: string;
  tracks?: DetailTrack[];
  transcript?: Transcript;
  transcriptStatus?: 'pending' | 'processing' | 'completed' | 'error';
  createdAt?: string;
  updatedAt?: string;
}

interface DetailEdit {
  id: string;
  name: string;
  thumbnail?: string;
  duration: number;
  createdAt?: string;
}

interface DetailExport {
  id: string;
  name: string;
  format?: string;
  resolution?: string;
  status?: string;
}

interface DetailSession {
  id: string;
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  invitees?: unknown[];
}

interface DetailProject {
  id: string;
  name?: string;
  recordings?: DetailRecording[];
  edits?: DetailEdit[];
  exports?: DetailExport[];
  session?: DetailSession;
}

interface DetailTabItem {
  id: ProjectTab;
  label: string;
  count: number;
  isPro?: boolean;
  icon: React.ReactNode;
}

export default function ProjectDetailPage() {
  const router = useRouter();
  const params = useParams();
  const { showToast } = useToast();
  const { deleteSession, setCreateSessionModalOpen, createSessionModalOpen, setProjectIdForSession } = useSession();
  const {
    activeTab,
    setActiveTab,
    uploadModalOpen,
    setUploadModalOpen,
    setSessionModalOpen,
  } = useProject();

  const projectId = params.id as string;

  const {
    data,
    loading,
    refetch,
    projectName,
    setProjectName,
    audioProgress,
    transcriptProgress,
    translationProgress,
    queuePositions,
    setTranscriptProgress,
    updateProject,
    updateRecording,
    moveRecording,
    deleteProject,
    deleteRecording,
    generateTranscript,
    translateAudioTrack,
  } = useProjectDetail(projectId);

  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [createDropdownOpen, setCreateDropdownOpen] = useState(false);
  const [menuDropdownOpen, setMenuDropdownOpen] = useState(false);
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  const [aiVoiceModalOpen, setAiVoiceModalOpen] = useState(false);
  const [aiTranslateModalOpen, setAiTranslateModalOpen] = useState(false);
  const [selectedRecordingForTranslation, setSelectedRecordingForTranslation] = useState<{id: string, name: string} | null>(null);
  const [isEditingName, setIsEditingName] = useState(false);
  const [editingRecordingId, setEditingRecordingId] = useState<string | null>(null);
  const [editedRecordingName, setEditedRecordingName] = useState('');
  const [recordingShareModalOpen, setRecordingShareModalOpen] = useState(false);
  const [selectedRecordingForShare, setSelectedRecordingForShare] = useState<{ id: string; name: string } | null>(null);
  const [selectedTrackIds, setSelectedTrackIds] = useState<Record<string, string>>({});
  const nameInputRef = useRef<HTMLInputElement>(null);
  const updateTimeoutRef = useRef<NodeJS.Timeout | undefined>(undefined);
  const playerRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Handle project name update with debounce
  const handleNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newName = e.target.value;
    setProjectName(newName);
    if (updateTimeoutRef.current) clearTimeout(updateTimeoutRef.current);
    updateTimeoutRef.current = setTimeout(() => updateProjectName(newName), 2000);
  };

  const handleNameBlur = () => {
    setIsEditingName(false);
    if (updateTimeoutRef.current) clearTimeout(updateTimeoutRef.current);
    updateProjectName(projectName);
  };

  const updateProjectName = async (name: string) => {
    if (name && name !== data?.project?.name) {
      try {
        await updateProject({ variables: { id: projectId, input: { name } } });
        showToast('success', 'Project name updated');
      } catch (err) {
        logger.error('Failed to update project name:', err);
        showToast('error', 'Failed to update project name');
        setProjectName(data?.project?.name || 'Untitled');
      }
    }
  };

  // Handle recording name save (on blur or Enter)
  const handleSaveRecordingName = async () => {
    if (!editingRecordingId || !editedRecordingName.trim()) {
      setEditingRecordingId(null);
      setEditedRecordingName('');
      return;
    }
    const recording = recordings.find((r) => r.id === editingRecordingId);
    if (editedRecordingName.trim() !== recording?.name) {
      try {
        await updateRecording({ variables: { id: editingRecordingId, input: { name: editedRecordingName.trim() } } });
        showToast('success', 'Recording renamed successfully');
      } catch (error) {
        logger.error('Failed to rename recording:', error);
        showToast('error', 'Failed to rename recording');
      }
    }
    setEditingRecordingId(null);
    setEditedRecordingName('');
  };

  // Auto-focus and select when editing recording name
  useEffect(() => {
    if (editingRecordingId && nameInputRef.current) {
      nameInputRef.current.focus();
      nameInputRef.current.select();
    }
  }, [editingRecordingId]);

  const handleCreateAction = (action: string) => {
    switch (action) {
      case 'edit':
        router.push(`/editor/${projectId}`);
        break;
      case 'record':
        setSessionModalOpen(true);
        break;
      case 'import':
        setUploadModalOpen(true);
        break;
      case 'ai-voice':
        setAiVoiceModalOpen(true);
        break;
      case 'plan':
        setProjectIdForSession(projectId);
        setCreateSessionModalOpen(true);
        break;
      default:
        showToast('info', `${action} feature coming soon`);
    }
  };

  const handleCopyShareLink = () => {
    const shareLink = `https://riverside.fm/dashboard/studios/${projectId}`;
    navigator.clipboard.writeText(shareLink);
    showToast('success', 'Share link copied to clipboard');
  };

  const handleRemoveProject = async () => {
    if (!confirm('Are you sure you want to delete this project? This will also remove all recordings, edits, and exports. This action cannot be undone.')) {
      return;
    }
    try {
      await deleteProject(projectId);
      showToast('success', 'Project deleted successfully');
      router.push('/dashboard/projects');
    } catch (error) {
      logger.error('Failed to delete project:', error);
      showToast('error', 'Failed to delete project');
    }
  };

  const handleRemoveSession = async () => {
    if (!session?.id) return;
    if (!confirm('Are you sure you want to remove this session? This action cannot be undone.')) return;
    try {
      await deleteSession(session.id);
      showToast('success', 'Session removed successfully');
      window.location.reload();
    } catch (error) {
      logger.error('Failed to remove session:', error);
      showToast('error', 'Failed to remove session');
    }
  };

  const project = data?.project as DetailProject | undefined;
  const recordings: DetailRecording[] = project?.recordings || [];
  const edits: DetailEdit[] = project?.edits || [];
  const exports: DetailExport[] = project?.exports || [];
  const session: DetailSession | undefined = project?.session;

  // Debug: Log session data
  React.useEffect(() => {
    if (session) {}
  }, [session]);

  const tabs: DetailTabItem[] = [
    {
      id: 'recordings',
      label: 'Recordings',
      count: recordings.length,
      icon: (
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
        </svg>
      ),
    },
    {
      id: 'made-for-you',
      label: 'Made for You',
      count: 0,
      isPro: true,
      icon: (
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
        </svg>
      ),
    },
    {
      id: 'edits',
      label: 'Edits',
      count: edits.length,
      icon: (
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
        </svg>
      ),
    },
    {
      id: 'exports',
      label: 'Exports',
      count: exports.length,
      icon: (
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
        </svg>
      ),
    },
  ];

  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };

  const handleDownloadTrack = async (track: DetailTrack, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000'}/api/stream/track/${track.id}`, {
        method: 'GET',
        credentials: 'include',
      });
      if (!response.ok) {
        if (response.status === 401) showToast('error', 'Session expired. Please log in again.');
        else if (response.status === 403) showToast('error', 'Access denied to this track.');
        else showToast('error', 'Failed to download track. Please try again.');
        return;
      }
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = track.name || `track_${track.id}.${track.type === 'video' ? 'mp4' : 'mp3'}`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      showToast('success', 'Track downloaded successfully');
    } catch {
      showToast('error', 'Failed to download track. Please try again.');
    }
  };

  const formatSessionDate = (dateString: string) => {
    if (!dateString) {
      logger.error('formatSessionDate: No date string provided');
      return { day: 'N/A', month: 'N/A', dayName: 'Invalid Date' };
    }
    const dateValue = typeof dateString === 'number' ? new Date(dateString).toISOString() : dateString;
    const date = new Date(dateValue);
    if (isNaN(date.getTime())) {
      logger.error('formatSessionDate: Invalid date:', dateString);
      return { day: 'N/A', month: 'N/A', dayName: 'Invalid Date' };
    }
    return {
      day: date.getDate(),
      month: date.toLocaleDateString('en-US', { month: 'short' }).toUpperCase(),
      dayName: date.toLocaleDateString('en-US', { weekday: 'long' }),
    };
  };

  if (loading) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center min-h-screen">
          <div className="spinner" />
        </div>
      </DashboardLayout>
    );
  }

  if (!project) {
    return (
      <DashboardLayout>
        <div className="flex flex-col items-center justify-center min-h-screen p-8">
          <h2 className="text-2xl font-bold text-white mb-4">Project not found</h2>
          <button onClick={() => router.push('/projects')} className="btn-secondary px-6 py-3 rounded-xl">
            Back to Projects
          </button>
        </div>
      </DashboardLayout>
    );
  }

  // Always show recordings tab (removed empty state)
  const showStartCreating = false;

  return (
    <DashboardLayout>
      <div className="p-8 relative z-10">
        {/* Breadcrumb and Header */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-2 text-sm text-gray-400">
            <button onClick={() => router.push('/dashboard/projects')} className="hover:text-white transition-colors">
              Projects
            </button>
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
            <span className="text-white">{projectName}</span>
          </div>

          {/* Three Dots Menu */}
          <div className="relative">
            <button
              onClick={() => setMenuDropdownOpen(!menuDropdownOpen)}
              className="p-1 text-gray-400 hover:text-white hover:bg-white/10 rounded transition-all"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z" />
              </svg>
            </button>
            <ProjectMenuDropdown
              isOpen={menuDropdownOpen}
              onClose={() => setMenuDropdownOpen(false)}
              onCopyShareLink={handleCopyShareLink}
              onRemove={handleRemoveProject}
            />
          </div>
        </div>

        {/* Project Title (Editable) and Actions */}
        <div className="flex items-center justify-between mb-8">
          <div className="flex-1 mr-4">
            <input
              ref={nameInputRef}
              type="text"
              value={projectName}
              onChange={handleNameChange}
              onFocus={() => setIsEditingName(true)}
              onBlur={handleNameBlur}
              className={`text-4xl font-bold text-white bg-transparent outline-none w-full ${
                isEditingName ? 'border-b-2 border-opus-purple-500 pb-1' : 'border-b-2 border-transparent'
              } transition-all`}
              placeholder="Untitled"
            />
          </div>
          <div className="flex items-center gap-3">
            <div className="relative">
              <button onClick={() => setShareModalOpen(!shareModalOpen)} className="btn-secondary px-4 py-2.5 rounded-xl font-semibold">
                Share
              </button>
              <ShareDropdown
                isOpen={shareModalOpen}
                onClose={() => setShareModalOpen(false)}
                projectId={projectId}
                projectName={projectName}
              />
            </div>
            <div className="relative">
              <button
                onClick={() => setCreateDropdownOpen(!createDropdownOpen)}
                className="btn-primary px-4 py-2.5 rounded-xl font-semibold flex items-center gap-2"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
                Create
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              <CreateDropdown
                isOpen={createDropdownOpen}
                onClose={() => setCreateDropdownOpen(false)}
                onSelect={handleCreateAction}
                showPlanSession={!session}
              />
            </div>
          </div>
        </div>

        {/* Session Section */}
        {session && (
          <div className="mt-8">
            <h2 className="text-lg font-semibold text-white mb-4">Sessions (1)</h2>
            <div className="flex items-center gap-6 p-6 bg-white/5 backdrop-blur-sm border border-white/10 rounded-2xl hover:bg-white/10 hover:border-white/20 transition-all">
              {/* Date Badge */}
              <div className="flex flex-col items-center shrink-0 w-20">
                <div className="text-gray-500 text-xs font-medium mb-1">{formatSessionDate(session.date).dayName}</div>
                <div className="text-white text-4xl font-bold leading-none mb-1">{formatSessionDate(session.date).day}</div>
                <div className="text-gray-500 text-sm font-semibold">{formatSessionDate(session.date).month}</div>
              </div>

              {/* Session Details */}
              <div className="flex-1 min-w-0">
                <h3 className="text-xl font-semibold text-white mb-2 hover:text-opus-purple-400 transition-colors">{session.name}</h3>
                <div className="flex items-center gap-4 text-sm text-gray-400">
                  <div className="flex items-center gap-2">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span>{session.startTime} - {session.endTime} ({session.timezone})</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-sm text-gray-400 mt-2">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                  </svg>
                  <span>{(session.invitees?.length || 0) === 0 ? 'No-one invited' : `${session.invitees?.length} invited`}</span>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-3 shrink-0">
                <button
                  onClick={() => router.push(`/studio/setup/${session.id}`)}
                  className="px-6 py-2.5 bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl text-white font-semibold transition-all"
                >
                  Start session
                </button>
                <div className="relative">
                  <button
                    onClick={() => setSessionMenuOpen(!sessionMenuOpen)}
                    className="p-2 hover:bg-white/10 rounded-xl transition-all text-gray-400 hover:text-white"
                  >
                    <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                      <path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z" />
                    </svg>
                  </button>
                  <AnimatePresence>
                    {sessionMenuOpen && (
                      <>
                        <motion.div
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          className="fixed inset-0 z-40"
                          onClick={() => setSessionMenuOpen(false)}
                        />
                        <motion.div
                          initial={{ opacity: 0, scale: 0.95 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.95 }}
                          className="absolute top-full right-0 mt-2 w-56 bg-black/60 backdrop-blur-xl border border-white/20 rounded-xl shadow-2xl overflow-hidden z-50"
                        >
                          <div className="py-2">
                            <button
                              onClick={() => { handleRemoveSession(); setSessionMenuOpen(false); }}
                              className="w-full flex items-center gap-3 px-4 py-3 text-red-400 hover:bg-red-500/10 transition-colors"
                            >
                              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                              </svg>
                              <span className="font-medium">Remove session</span>
                            </button>
                          </div>
                        </motion.div>
                      </>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tabs */}
        {!showStartCreating && (
          <div className="mb-12 mt-8">
            <div className="flex items-center gap-8 border-b border-white/10">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative flex items-center gap-2.5 pb-4 font-medium transition-all duration-200 ${
                    activeTab === tab.id ? 'text-white' : 'text-gray-400 hover:text-gray-300'
                  }`}
                >
                  <span className={`transition-colors duration-200 ${activeTab === tab.id ? 'text-white' : 'text-gray-500'}`}>
                    {tab.icon}
                  </span>
                  <span className="text-[15px]">{tab.label}</span>
                  {tab.isPro && (
                    <span className="px-2 py-0.5 text-[10px] rounded-md font-bold bg-gradient-to-r from-yellow-500/20 to-orange-500/20 text-yellow-400 border border-yellow-500/40">
                      PRO
                    </span>
                  )}
                  {activeTab === tab.id && (
                    <motion.div
                      layoutId="activeTabIndicator"
                      className="absolute bottom-0 left-0 right-0 h-0.5 bg-gradient-to-r from-opus-purple-600 via-opus-purple-500 to-opus-purple-600"
                      transition={{ type: 'spring', bounce: 0.2, duration: 0.6 }}
                    />
                  )}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Show Start Creating or Tab Content */}
        {showStartCreating ? (
          <div className="flex items-center justify-center min-h-[calc(100vh-12rem)]">
            <StartCreatingEmptyState
              onPlan={() => setSessionModalOpen(true)}
              onRecord={() => setSessionModalOpen(true)}
              onUpload={() => setUploadModalOpen(true)}
              onEdit={() => setActiveTab('edits')}
            />
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              transition={{ duration: 0.3 }}
            >
            {/* Recordings Tab */}
            {activeTab === 'recordings' && (
              <>
                {recordings.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-20 text-center">
                    <div className="w-16 h-16 mb-6 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center">
                      <svg className="w-8 h-8 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                      </svg>
                    </div>
                    <h3 className="text-xl font-semibold text-white mb-2">No recordings yet</h3>
                    <p className="text-gray-400 text-sm mb-6 max-w-sm">All your edits will show up here.</p>
                    <div className="flex items-center gap-3">
                      <button onClick={() => setSessionModalOpen(true)} className="btn-primary px-6 py-3 rounded-xl flex items-center gap-2">
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z" />
                        </svg>
                        Record
                      </button>
                      <button onClick={() => setUploadModalOpen(true)} className="btn-secondary px-6 py-3 rounded-xl flex items-center gap-2">
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                        </svg>
                        Upload
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-8">
                    {recordings.map((recording) => (
                  <div key={recording.id} className="space-y-4">
                    {/* Player */}
                    <div ref={(el) => { playerRefs.current[recording.id] = el; }} className="max-w-md">
                      {(() => {
                        const selectedTrackId = selectedTrackIds[recording.id] || recording.tracks?.[0]?.id || '';
                        const currentTrack = recording.tracks?.find((t) => t.id === selectedTrackId) || recording.tracks?.[0];
                        return (
                          <MinimalMediaPlayer
                            key={selectedTrackId}
                            trackId={selectedTrackId}
                            type={(currentTrack?.type === 'video' ? 'video' : 'audio') as 'video' | 'audio'}
                            recordingId={recording.id}
                          />
                        );
                      })()}
                    </div>

                    {/* Title, Info & Actions Row */}
                    <div className="max-w-md flex items-start justify-between gap-4">
                      <div className="flex-1 min-w-0">
                        {editingRecordingId === recording.id ? (
                          <input
                            ref={nameInputRef}
                            type="text"
                            value={editedRecordingName}
                            onChange={(e) => setEditedRecordingName(e.target.value)}
                            onBlur={handleSaveRecordingName}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleSaveRecordingName();
                              if (e.key === 'Escape') { setEditingRecordingId(null); setEditedRecordingName(''); }
                            }}
                            className="w-full text-white font-semibold text-lg bg-transparent outline-none border-b-2 border-opus-purple-500 pb-1 mb-1 transition-all"
                          />
                        ) : (
                          <h3
                            className="text-white font-semibold text-lg mb-1 truncate cursor-pointer hover:text-opus-purple-400 transition-colors"
                            onClick={() => { setEditingRecordingId(recording.id); setEditedRecordingName(recording.name); }}
                          >
                            {recording.name}
                          </h3>
                        )}
                        <p className="text-gray-400 text-sm">
                          {recording.createdAt && `Created ${formatDate(recording.createdAt)}`} • {formatDuration(recording.duration)}
                        </p>
                      </div>

                      {/* Action Buttons */}
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <button
                          onClick={() => router.push(`/editor/${recording.id}`)}
                          className="px-4 py-2 flex items-center gap-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg transition-colors text-sm text-white font-medium"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                          </svg>
                          Edit
                        </button>
                        <div className="relative">
                          <button
                            onClick={() => { setSelectedRecordingForShare({ id: recording.id, name: recording.name }); setRecordingShareModalOpen(true); }}
                            className="px-4 py-2 flex items-center gap-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg transition-colors text-sm text-white font-medium"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
                            </svg>
                            Share
                          </button>
                          {selectedRecordingForShare?.id === recording.id && (
                            <RecordingShareModal
                              isOpen={recordingShareModalOpen}
                              onClose={() => { setRecordingShareModalOpen(false); setSelectedRecordingForShare(null); }}
                              recordingId={recording.id}
                              recordingName={recording.name}
                            />
                          )}
                        </div>
                        <RecordingDropdownMenu
                          recordingId={recording.id}
                          recordingName={recording.name}
                          currentProjectId={projectId}
                          hasReadyAudioTrack={recording.tracks?.some((track) =>
                            (track.type === 'audio' || track.type === 'video') && track.status === 'ready'
                          )}
                          transcriptStatus={recording.transcriptStatus}
                          hasTranscript={!!recording.transcript}
                          onEdit={() => router.push(`/editor/${recording.id}`)}
                          onRename={() => { setEditingRecordingId(recording.id); setEditedRecordingName(recording.name); }}
                          onAITranslate={() => {
                            setSelectedRecordingForTranslation({ id: recording.id, name: recording.name });
                            setAiTranslateModalOpen(true);
                          }}
                          onMoveToProject={async (targetProjectId) => {
                            try {
                              await moveRecording({ variables: { recordingId: recording.id, targetProjectId } });
                              showToast('success', 'Recording moved successfully');
                            } catch (error) {
                              logger.error('Failed to move recording:', error);
                              showToast('error', 'Failed to move recording');
                            }
                          }}
                          onGenerateTranscript={async () => {
                            if (recording.transcriptStatus === 'completed' || recording.transcript) {
                              setActiveTab('made-for-you');
                              showToast('success', 'Transcript is ready! Switched to Made for You view.');
                              return;
                            }
                            if (recording.transcriptStatus === 'processing') {
                              setActiveTab('made-for-you');
                              showToast('info', 'Transcription is already in progress. Switched to Made for You view.');
                              return;
                            }
                            try {
                              await generateTranscript(recording.id);
                              await refetch();
                              showToast('success', 'Transcription started');
                            } catch (error) {
                              logger.error('Failed to generate transcript:', error);
                              showToast('error', error instanceof Error ? error.message : 'Failed to generate transcript');
                            }
                          }}
                          onDelete={async () => {
                            if (confirm('Are you sure you want to delete this recording?')) {
                              try {
                                await deleteRecording(recording.id);
                                await refetch();
                                showToast('success', 'Recording deleted successfully');
                              } catch {
                                showToast('error', 'Failed to delete recording');
                              }
                            }
                          }}
                        />
                      </div>
                    </div>

                    {/* Tracks Section */}
                    {recording.tracks && recording.tracks.length > 0 && (
                      <div className="w-full">
                        <h4 className="text-white font-semibold text-base mb-3">Tracks</h4>
                        <div className="space-y-2">
                          {recording.tracks
                            .filter((track) => track.hidden !== true)
                            .map((track, index: number) => (
                            <div key={track.id || index} className="glass-card rounded-lg p-4 border border-white/10 flex items-center justify-between">
                              <div className="flex items-center gap-4">
                                <div className="w-16 h-16 rounded bg-gradient-to-br from-opus-purple-600/20 to-opus-gold-500/20 flex items-center justify-center">
                                  {track.thumbnail ? (
                                    // eslint-disable-next-line @next/next/no-img-element -- dynamic remote thumbnail in fixed-size box; next/image swap would change layout
                                    <img src={track.thumbnail} alt={track.name} className="w-full h-full object-cover rounded" />
                                  ) : track.type === 'audio' ? (
                                    <svg className="w-6 h-6 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
                                    </svg>
                                  ) : (
                                    <svg className="w-6 h-6 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                                    </svg>
                                  )}
                                </div>
                                <div className="flex-1">
                                  <h5 className="text-white font-medium text-sm">{track.name || `Track ${index + 1}`}</h5>
                                  <div className="flex items-center gap-3 text-xs text-gray-400 mt-1">
                                    <span>{formatDuration(track.duration || 0)}</span>
                                    {track.resolution && (<><span>•</span><span>{track.resolution}</span></>)}
                                    {queuePositions[track.id] ? (
                                      <><span>•</span>
                                      <span className="flex items-center gap-1">
                                        <svg className="w-3 h-3 text-yellow-400 animate-pulse" fill="currentColor" viewBox="0 0 20 20">
                                          <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-12a1 1 0 10-2 0v4a1 1 0 00.293.707l2.828 2.829a1 1 0 101.415-1.415L11 9.586V6z" clipRule="evenodd" />
                                        </svg>
                                        <span className="text-yellow-400">Queued - Position #{queuePositions[track.id].position}</span>
                                      </span></>
                                    ) : track.status === 'processing' && (audioProgress[track.id] !== undefined || translationProgress[track.id] !== undefined) ? (
                                      <><span>•</span>
                                      <span className="flex items-center gap-2">
                                        <div className="w-32 h-1.5 bg-white/10 rounded-full overflow-hidden">
                                          <div className="h-full bg-purple-500 transition-all duration-300" style={{ width: `${audioProgress[track.id] ?? translationProgress[track.id]}%` }} />
                                        </div>
                                        <span className="text-purple-400">{audioProgress[track.id] ?? translationProgress[track.id]}%</span>
                                      </span></>
                                    ) : track.status === 'processing' ? (
                                      <><span>•</span>
                                      <span className="flex items-center gap-1">
                                        <svg className="w-3 h-3 text-purple-400 animate-spin" fill="none" viewBox="0 0 24 24">
                                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                        </svg>
                                        <span className="text-purple-400">Processing...</span>
                                      </span></>
                                    ) : track.status === 'error' ? (
                                      <><span>•</span>
                                      <span className="flex items-center gap-1">
                                        <svg className="w-3 h-3 text-red-400" fill="currentColor" viewBox="0 0 20 20">
                                          <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
                                        </svg>
                                        <span className="text-red-400">Failed</span>
                                      </span></>
                                    ) : track.status && (
                                      <><span>•</span>
                                      <span className="flex items-center gap-1">
                                        {track.status === 'ready' && (
                                          <svg className="w-3 h-3 text-green-400" fill="currentColor" viewBox="0 0 20 20">
                                            <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                                          </svg>
                                        )}
                                        {track.status}
                                      </span></>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Track Action Buttons */}
                              <div className="flex items-center gap-2">
                                {track.status === 'error' && track.name.includes('(') && (
                                  <button
                                    onClick={async () => {
                                      try {
                                        if (!recording.transcript && recording.transcriptStatus !== 'completed') {
                                          showToast('info', 'Generating transcript first...');
                                          await generateTranscript(recording.id);
                                          showToast('success', 'Transcript generation started. Translation will begin after.');
                                        } else if (track.targetLanguage && track.voiceId) {
                                          showToast('info', 'Retrying translation...');
                                          const result = await translateAudioTrack(recording.id, track.targetLanguage, track.voiceId);
                                          if (result?.success) {
                                            showToast('success', 'Translation restarted! Check the track progress.');
                                          } else {
                                            throw new Error(result?.message || 'Failed to retry translation');
                                          }
                                        } else {
                                          setSelectedRecordingForTranslation({ id: recording.id, name: recording.name });
                                          setAiTranslateModalOpen(true);
                                        }
                                      } catch (error) {
                                        logger.error('Failed to retry translation:', error);
                                        showToast('error', error instanceof Error ? error.message : 'Failed to retry translation');
                                      }
                                    }}
                                    className="p-2 rounded-lg text-yellow-400 hover:text-yellow-300 hover:bg-yellow-500/10 transition-all"
                                    title="Retry translation"
                                  >
                                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                                    </svg>
                                  </button>
                                )}
                                <button
                                  onClick={() => {
                                    setSelectedTrackIds(prev => ({ ...prev, [recording.id]: track.id }));
                                    playerRefs.current[recording.id]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                                  }}
                                  disabled={track.status !== 'ready'}
                                  className={`p-2 rounded-lg transition-all ${
                                    selectedTrackIds[recording.id] === track.id
                                      ? 'text-opus-purple-400 bg-opus-purple-500/10'
                                      : track.status === 'ready'
                                      ? 'text-gray-400 hover:text-white hover:bg-white/10'
                                      : 'text-gray-600 cursor-not-allowed opacity-50'
                                  }`}
                                  title={track.status === 'ready' ? 'Play track' : 'Track not ready for playback'}
                                >
                                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                  </svg>
                                </button>
                                <button
                                  onClick={(e) => handleDownloadTrack(track, e)}
                                  disabled={track.status !== 'ready'}
                                  className={`p-2 rounded-lg transition-all ${
                                    track.status === 'ready'
                                      ? 'text-gray-400 hover:text-white hover:bg-white/10'
                                      : 'text-gray-600 cursor-not-allowed opacity-50'
                                  }`}
                                  title={track.status === 'ready' ? 'Download track' : 'Track not ready for download'}
                                >
                                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                  </svg>
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    </div>
                    ))}
                </div>
                )}
              </>
            )}

            {/* Made for You Tab */}
            {activeTab === 'made-for-you' && (
              <>
                {recordings.filter((r) =>
                  r.transcript ||
                  r.transcriptStatus === 'completed' ||
                  r.transcriptStatus === 'processing' ||
                  r.transcriptStatus === 'error' ||
                  queuePositions[r.id]?.type === 'transcription' ||
                  r.tracks?.some((t) => t.status === 'error' && t.name.includes('('))
                ).length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-20 text-center">
                    <div className="w-16 h-16 mb-6 rounded-2xl bg-gradient-to-br from-yellow-500/10 to-orange-500/10 border border-yellow-500/20 flex items-center justify-center">
                      <svg className="w-8 h-8 text-yellow-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
                      </svg>
                    </div>
                    <h3 className="text-xl font-semibold text-white mb-2">No transcripts yet</h3>
                    <p className="text-gray-400 text-sm mb-6 max-w-sm">
                      Generate transcripts from your recordings to view them here with AI-powered features.
                    </p>
                  </div>
                ) : (
                  <RecordingWithTranscript
                    recordings={recordings.filter((r) =>
                      r.transcript ||
                      r.transcriptStatus === 'completed' ||
                      r.transcriptStatus === 'processing' ||
                      r.transcriptStatus === 'error' ||
                      queuePositions[r.id]?.type === 'transcription' ||
                      r.tracks?.some((t) => t.status === 'error' && t.name.includes('('))
                    )}
                    transcriptProgress={transcriptProgress}
                    queuePositions={queuePositions}
                    onRetryTranscript={async (recordingId: string) => {
                      try {
                        await generateTranscript(recordingId);
                        await refetch();
                        showToast('success', 'Transcription restarted');
                        setTranscriptProgress((prev) => {
                          const next = { ...prev };
                          delete next[recordingId];
                          return next;
                        });
                      } catch (error) {
                        logger.error('Failed to retry transcript:', error);
                        showToast('error', error instanceof Error ? error.message : 'Failed to restart transcription');
                      }
                    }}
                  />
                )}
              </>
            )}

            {/* Edits Tab */}
            {activeTab === 'edits' && (
              <div>
                {edits.length > 0 ? (
                  <div className="space-y-8">
                    {edits.map((edit) => (
                      <div key={edit.id} className="max-w-2xl">
                        <div className="glass-card rounded-xl overflow-hidden border border-white/10">
                          <div className="relative aspect-video bg-black">
                            {edit.thumbnail && (
                              // eslint-disable-next-line @next/next/no-img-element -- dynamic remote thumbnail in aspect-video box; next/image swap would change layout
                              <img src={edit.thumbnail} alt={edit.name} className="w-full h-full object-cover" />
                            )}
                            <div className="absolute bottom-3 right-3 px-2 py-1 bg-black/80 text-white text-xs font-medium rounded">
                              {formatDuration(edit.duration)}
                            </div>
                          </div>
                        </div>
                        <div className="mt-4">
                          <h3 className="text-white font-semibold text-lg mb-1">{edit.name}</h3>
                          <p className="text-gray-400 text-sm">{edit.createdAt && `Edited ${formatDate(edit.createdAt)}`}</p>
                        </div>
                        <div className="flex items-center gap-3 mt-4">
                          <button onClick={() => router.push(`/editor/${edit.id}`)} className="btn-secondary px-4 py-2 rounded-xl flex items-center gap-2">
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                            </svg>
                            Edit
                          </button>
                          <button onClick={() => setShareModalOpen(true)} className="btn-secondary px-4 py-2 rounded-xl flex items-center gap-2">
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
                            </svg>
                            Share
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-20 text-center">
                    <div className="w-16 h-16 mb-6 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center">
                      <svg className="w-8 h-8 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                      </svg>
                    </div>
                    <h3 className="text-xl font-semibold text-white mb-2">No edits yet</h3>
                    <p className="text-gray-400 text-sm mb-6 max-w-sm">Edit your recordings to create polished content.</p>
                    <button
                      onClick={() => recordings.length > 0 && router.push(`/editor/${recordings[0].id}`)}
                      disabled={recordings.length === 0}
                      className="btn-primary px-6 py-3 rounded-xl flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                      </svg>
                      Start Editing
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Exports Tab */}
            {activeTab === 'exports' && (
              <div>
                {exports.length > 0 ? (
                  <div className="space-y-4 max-w-2xl">
                    {exports.map((exportItem) => (
                      <div key={exportItem.id} className="glass-card rounded-lg p-4 border border-white/10 flex items-center justify-between">
                        <div className="flex items-center gap-4">
                          <div className="w-12 h-12 rounded bg-gradient-to-br from-opus-purple-600/20 to-opus-gold-500/20 flex items-center justify-center">
                            <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M9 19l3 3m0 0l3-3m-3 3V10" />
                            </svg>
                          </div>
                          <div>
                            <h3 className="text-white font-medium text-sm">{exportItem.name}</h3>
                            <div className="flex items-center gap-3 text-xs text-gray-400 mt-1">
                              <span>{exportItem.format?.toUpperCase() || 'MP4'}</span>
                              <span>•</span>
                              <span>{exportItem.resolution || 'Original'}</span>
                              <span>•</span>
                              <span className={
                                exportItem.status === 'completed' ? 'text-green-400'
                                : exportItem.status === 'processing' ? 'text-yellow-400'
                                : exportItem.status === 'failed' ? 'text-red-400'
                                : 'text-gray-400'
                              }>
                                {exportItem.status || 'Ready'}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-lg transition-all">
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                            </svg>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-20 text-center">
                    <div className="w-16 h-16 mb-6 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center">
                      <svg className="w-8 h-8 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                      </svg>
                    </div>
                    <h3 className="text-xl font-semibold text-white mb-2">No exports yet</h3>
                    <p className="text-gray-400 text-sm max-w-sm">Your exported files will appear here.</p>
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </AnimatePresence>
        )}
      </div>

      {/* Upload Modal */}
      {project && (
        <UploadModal isOpen={uploadModalOpen} onClose={() => setUploadModalOpen(false)} projectId={project.id} />
      )}

      {/* AI Voice Modal */}
      {project && (
        <AIVoiceModal
          isOpen={aiVoiceModalOpen}
          onClose={() => setAiVoiceModalOpen(false)}
          projectId={project.id}
          onRecordingCreated={() => window.location.reload()}
        />
      )}

      {/* AI Translate Modal */}
      {selectedRecordingForTranslation && (
        <AITranslateModal
          isOpen={aiTranslateModalOpen}
          onClose={() => { setAiTranslateModalOpen(false); setSelectedRecordingForTranslation(null); }}
          recordingId={selectedRecordingForTranslation.id}
          recordingName={selectedRecordingForTranslation.name}
          onTranslationComplete={() => window.location.reload()}
        />
      )}

      {/* Create Session Modal */}
      <CreateSessionModal
        isOpen={createSessionModalOpen}
        onClose={() => setCreateSessionModalOpen(false)}
        onSuccess={() => { showToast('success', 'Session created and linked to project'); window.location.reload(); }}
      />
    </DashboardLayout>
  );
}
