'use client';

import { logger } from '@/lib/logger';

import React, { useEffect, useState, useRef } from 'react';
import { motion } from 'framer-motion';
import Lottie from 'lottie-react';
import { useRouter, useParams } from 'next/navigation';
import {
  ChevronRight,
  MoreVertical,
  Plus,
  ChevronDown,
  Clock,
  Video,
  Sparkles,
  Pencil,
  FileDown,
  Music,
  Play,
  Download,
  RefreshCw,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Upload as UploadIcon,
  Rows3,
  Columns3,
  X,
} from 'lucide-react';
import { DashboardShell, Button, Badge } from '@/components/cue';
import UploadModal from '@/components/modals/UploadModal';
import AIVoiceModal from '@/components/modals/AIVoiceModal';
import AITranslateModal from '@/components/modals/AITranslateModal';
import CreateDropdown from '@/components/dropdowns/CreateDropdown';
import ProjectMenuDropdown from '@/components/dropdowns/ProjectMenuDropdown';
import RecordingDropdownMenu from '@/components/dropdowns/RecordingDropdownMenu';
import CreateSessionModal from '@/components/CreateSessionModal';
import MinimalMediaPlayer from '@/components/player/MinimalMediaPlayer';
import { API_BASE_URL } from '@/lib/api-config';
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
  sessionId?: string;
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
  status?: 'scheduled' | 'waiting' | 'active' | 'ended' | 'cancelled';
  recordingActive?: boolean;
  shareToken?: string;
  invitees?: { email: string; role: string }[];
}

interface DetailProject {
  id: string;
  name?: string;
  createdAt?: string;
  recordings?: DetailRecording[];
  edits?: DetailEdit[];
  exports?: DetailExport[];
  session?: DetailSession;
  sessions?: DetailSession[];
}

interface DetailTabItem {
  id: ProjectTab;
  label: string;
  count: number;
  isPro?: boolean;
  icon: React.ReactNode;
}

// Collapsible section header used in the "sections" asset view.
/** Friendly empty state with a looping Lottie (lime dashed ring + media card)
 *  instead of a bare line of text. Falls back to nothing if the asset misses. */
function EmptyMedia({ title, hint }: { title: string; hint?: string }) {
  const [anim, setAnim] = useState<object | null>(null);
  useEffect(() => {
    let alive = true;
    fetch('/lottie/empty-media.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive) setAnim(d); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  return (
    <div className="flex flex-col items-center justify-center py-12 text-center">
      <div className="h-28 w-28">
        {anim && <Lottie animationData={anim} loop className="h-full w-full" />}
      </div>
      <p className="mt-2 text-sm font-medium text-cue-text">{title}</p>
      {hint && <p className="mt-1 max-w-xs text-sm text-cue-muted">{hint}</p>}
    </div>
  );
}

function SectionHeader({
  label, count, icon, collapsed, onToggle,
}: {
  id: string;
  label: string;
  count: number;
  icon: React.ReactNode;
  collapsed: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      onClick={onToggle}
      className="group mb-4 flex w-full items-center gap-2.5 text-left text-sm font-medium"
    >
      <ChevronDown size={16} className={`text-cue-faint transition-transform ${collapsed ? '-rotate-90' : ''}`} />
      <span className="text-cue-lime">{icon}</span>
      <span className="text-cue-text">{label}</span>
      <span className="text-cue-faint">{count}</span>
    </button>
  );
}

export default function ProjectDetailPage() {
  const router = useRouter();
  const params = useParams();
  const { showToast } = useToast();
  const { setCreateSessionModalOpen, createSessionModalOpen, setProjectIdForSession, createQuickSession } = useSession();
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

  const [createDropdownOpen, setCreateDropdownOpen] = useState(false);
  const [menuDropdownOpen, setMenuDropdownOpen] = useState(false);
  // Asset view: 'sections' (all non-empty stacked, default) or 'tabs' (one at a
  // time). Persisted. Empty asset types are hidden in BOTH modes.
  const [assetView, setAssetView] = useState<'sections' | 'tabs'>('sections');
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  // When a session is opened from the Sessions view, the Recordings view filters
  // to that session and shows a dismissible chip. null = show all recordings.
  const [sessionFilter, setSessionFilter] = useState<{ id: string; name: string } | null>(null);
  // Editing a scheduled session in place from the Sessions view.
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  useEffect(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('studioAssetView') : null;
    if (saved === 'tabs' || saved === 'sections') setAssetView(saved);
  }, []);
  const chooseAssetView = (v: 'sections' | 'tabs') => {
    setAssetView(v);
    if (typeof window !== 'undefined') localStorage.setItem('studioAssetView', v);
  };
  const [aiVoiceModalOpen, setAiVoiceModalOpen] = useState(false);
  const [aiTranslateModalOpen, setAiTranslateModalOpen] = useState(false);
  const [selectedRecordingForTranslation, setSelectedRecordingForTranslation] = useState<{id: string, name: string} | null>(null);
  const [isEditingName, setIsEditingName] = useState(false);
  const [editingRecordingId, setEditingRecordingId] = useState<string | null>(null);
  const [editedRecordingName, setEditedRecordingName] = useState('');
  const [selectedTrackIds, setSelectedTrackIds] = useState<Record<string, string>>({});
  // Track ids the user pressed Play on — the player auto-starts when it mounts.
  const [autoPlayTrackIds, setAutoPlayTrackIds] = useState<Record<string, boolean>>({});
  // Which recording row is expanded to reveal its player + tracks (accordion).
  const [expandedRecordingId, setExpandedRecordingId] = useState<string | null>(null);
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
        showToast('success', 'Studio name updated');
      } catch (err) {
        logger.error('Failed to update project name:', err);
        showToast('error', 'Failed to update studio name');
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

  const [isStartingRecording, setIsStartingRecording] = useState(false);

  // "Record now" — zero-friction path. Creates a session attached to this
  // project with sensible defaults and drops straight into the studio. No form.
  const handleRecordNow = async () => {
    if (isStartingRecording) return;
    setIsStartingRecording(true);
    try {
      const session = await createQuickSession(undefined, projectId);
      router.push(`/studio/setup/${session.id}`);
    } catch (err) {
      logger.error('Failed to start recording:', err);
      showToast('error', 'Could not start recording');
      setIsStartingRecording(false);
    }
  };

  const handleCreateAction = (action: string) => {
    switch (action) {
      case 'edit':
        router.push(`/editor/${projectId}`);
        break;
      case 'record':
        handleRecordNow();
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
    if (!confirm('Are you sure you want to delete this studio? This will also remove all recordings, edits, and exports. This action cannot be undone.')) {
      return;
    }
    try {
      await deleteProject(projectId);
      showToast('success', 'Studio deleted');
      router.push('/dashboard/projects');
    } catch (error) {
      logger.error('Failed to delete project:', error);
      showToast('error', 'Failed to delete studio');
    }
  };


  // Task B: enter the studio for a recording event (scheduled, waiting, or live).
  const handleStartSession = (sessionId: string) => {
    router.push(`/studio/setup/${sessionId}`);
  };

  // Open an ended session's recordings: filter the Recordings view to it and
  // surface it. In tabs mode switch the active tab; in sections mode just expand
  // Recordings + scroll to it (the filter chip tells the user what's shown).
  const openSessionRecordings = (sessionId: string, sessionName: string) => {
    setSessionFilter({ id: sessionId, name: sessionName });
    if (assetView === 'tabs') {
      setActiveTab('recordings');
    } else {
      setCollapsedSections((s) => ({ ...s, recordings: false }));
      if (typeof document !== 'undefined') {
        document.getElementById('section-recordings')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  // Sections / Tabs view toggle — reused in both the tab bar (tabs mode) and
  // inline on the first section header (sections mode), so it's never floating.
  const viewToggle = (
    <div className="flex items-center gap-0.5 rounded-cue border border-white/10 bg-white/[0.04] p-0.5">
      <button
        onClick={() => chooseAssetView('sections')}
        className={`rounded-[0.5rem] p-1.5 transition-colors ${assetView === 'sections' ? 'bg-white/10 text-cue-text' : 'text-cue-muted hover:text-cue-text'}`}
        aria-label="Sections view" title="Sections"
      >
        <Rows3 size={16} />
      </button>
      <button
        onClick={() => chooseAssetView('tabs')}
        className={`rounded-[0.5rem] p-1.5 transition-colors ${assetView === 'tabs' ? 'bg-white/10 text-cue-text' : 'text-cue-muted hover:text-cue-text'}`}
        aria-label="Tabs view" title="Tabs"
      >
        <Columns3 size={16} />
      </button>
    </div>
  );

  const project = data?.project as DetailProject | undefined;
  const recordings: DetailRecording[] = project?.recordings || [];

  // A single-recording studio reads as "the recording" — auto-expand it so the
  // user doesn't land on one closed row they have to click open.
  useEffect(() => {
    const recs = project?.recordings || [];
    if (recs.length === 1 && expandedRecordingId === null) {
      setExpandedRecordingId(recs[0].id);
    }
  }, [project?.recordings, expandedRecordingId]);

  const edits: DetailEdit[] = project?.edits || [];
  const exports: DetailExport[] = project?.exports || [];
  const session: DetailSession | undefined = project?.session;

  // The recording events under this project — the "spine". Prefer the full
  // list; fall back to the legacy single `session` so old projects still show.
  const sessions: DetailSession[] =
    project?.sessions && project.sessions.length > 0
      ? project.sessions
      : session
        ? [session]
        : [];

  // Group recordings under their session; everything without a session is an upload.
  const recordingsForSession = (sessionId: string) => recordings.filter((r) => r.sessionId === sessionId);
  // Origin label for a recording in the flat Recordings list: which session it
  // came from, or "Upload" if it wasn't tied to one.
  const recordingOrigin = (r: DetailRecording): string => {
    if (!r.sessionId) return 'Upload';
    const s = sessions.find((x) => x.id === r.sessionId);
    return s ? `from ${s.name?.trim() || 'session'}` : 'Recording';
  };

  // Total runtime across all recordings, for the studio meta line.
  const totalDuration = recordings.reduce((sum, r) => sum + (r.duration || 0), 0);

  // Recordings that have (or are generating) a transcript — drives the
  // "Made for You" count so the section/tab hides only when truly empty.
  const madeForYou = recordings.filter((r) =>
    r.transcript ||
    r.transcriptStatus === 'completed' ||
    r.transcriptStatus === 'processing' ||
    r.transcriptStatus === 'error' ||
    queuePositions[r.id]?.type === 'transcription' ||
    r.tracks?.some((t) => t.status === 'error' && t.name.includes('('))
  );

  const tabs: DetailTabItem[] = [
    {
      id: 'sessions',
      label: 'Sessions',
      count: sessions.length,
      icon: <Clock className="h-[18px] w-[18px]" strokeWidth={1.75} />,
    },
    {
      id: 'recordings',
      label: 'Recordings',
      count: recordings.length,
      icon: <Video className="h-[18px] w-[18px]" strokeWidth={1.75} />,
    },
    {
      id: 'made-for-you',
      label: 'Made for You',
      count: madeForYou.length,
      isPro: true,
      icon: <Sparkles className="h-[18px] w-[18px]" strokeWidth={1.75} />,
    },
    {
      id: 'edits',
      label: 'Edits',
      count: edits.length,
      icon: <Pencil className="h-[18px] w-[18px]" strokeWidth={1.75} />,
    },
    {
      id: 'exports',
      label: 'Exports',
      count: exports.length,
      icon: <FileDown className="h-[18px] w-[18px]" strokeWidth={1.75} />,
    },
  ];

  // Hide empty asset types (no dead "Made for You"/empty Exports). Recordings
  // stays visible whenever the studio has any content so there's always a home.
  const anyContent = recordings.length > 0 || edits.length > 0 || exports.length > 0 || sessions.length > 0;
  const visibleTabs = tabs.filter((t) => (t.count ?? 0) > 0 || (t.id === 'recordings' && anyContent));

  // Keep the active tab valid as content changes (e.g. all recordings deleted).
  useEffect(() => {
    if (assetView === 'tabs' && visibleTabs.length > 0 && !visibleTabs.some((t) => t.id === activeTab)) {
      setActiveTab(visibleTabs[0].id);
    }
  }, [assetView, visibleTabs, activeTab, setActiveTab]);

  // Whether to render a given asset block: in tabs mode only the active tab;
  // in sections mode every visible (non-empty) section.
  const showBlock = (id: ProjectTab) =>
    assetView === 'tabs'
      ? activeTab === id
      : visibleTabs.some((t) => t.id === id) && !collapsedSections[id];
  const sectionVisible = (id: ProjectTab) => visibleTabs.some((t) => t.id === id);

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
      <DashboardShell title="Studio">
        <div className="flex min-h-[calc(100vh-12rem)] items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-cue-lime" />
        </div>
      </DashboardShell>
    );
  }

  if (!project) {
    return (
      <DashboardShell title="Studio">
        <div className="flex min-h-[calc(100vh-12rem)] flex-col items-center justify-center p-8 text-center">
          <h2 className="mb-4 font-display text-2xl font-medium tracking-tight text-cue-text">Studio not found</h2>
          <Button variant="ghost" onClick={() => router.push('/dashboard/projects')}>
            Back to Studios
          </Button>
        </div>
      </DashboardShell>
    );
  }

  // Always show recordings tab (removed empty state)
  const showStartCreating = false;

  // Header = ONE primary (Create) + ONE overflow menu (⋮). Share / Copy link /
  // Rename / Delete all live in the ⋮ — no standalone Share button. "Share" and
  // "Copy link" did the same thing (hand over a link), so only Copy link remains.
  const headerAction = (
    <>
      <div className="relative">
        <Button size="sm" onClick={() => setCreateDropdownOpen(!createDropdownOpen)}>
          <Plus size={16} />
          Create
          <ChevronDown size={14} />
        </Button>
        <CreateDropdown
          isOpen={createDropdownOpen}
          onClose={() => setCreateDropdownOpen(false)}
          onSelect={handleCreateAction}
        />
      </div>
      <div className="relative">
        <button
          onClick={() => setMenuDropdownOpen(!menuDropdownOpen)}
          className="rounded-cue p-2 text-cue-muted transition-colors hover:bg-white/[0.06] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
          aria-label="Studio options"
        >
          <MoreVertical size={18} />
        </button>
        <ProjectMenuDropdown
          isOpen={menuDropdownOpen}
          onClose={() => setMenuDropdownOpen(false)}
          onCopyShareLink={handleCopyShareLink}
          onRename={() => nameInputRef.current?.focus()}
          onRemove={handleRemoveProject}
        />
      </div>
    </>
  );

  return (
    <DashboardShell title="" action={headerAction}>
      <div className="relative z-10">
        {/* Breadcrumb */}
        <div className="mb-6 flex items-center gap-2 text-sm text-cue-muted">
          <button onClick={() => router.push('/dashboard/projects')} className="transition-colors hover:text-cue-text">
            Studios
          </button>
          <ChevronRight size={14} className="text-cue-faint" />
          <span className="text-cue-text">{projectName}</span>
        </div>

        {/* Project Title (Editable) */}
        <div className="mb-2">
          <input
            ref={nameInputRef}
            type="text"
            value={projectName}
            onChange={handleNameChange}
            onFocus={() => setIsEditingName(true)}
            onBlur={handleNameBlur}
            className={`w-full bg-transparent font-display text-4xl font-medium tracking-tight text-cue-text outline-none transition-all ${
              isEditingName ? 'border-b-2 border-cue-lime/55 pb-1' : 'border-b-2 border-transparent'
            }`}
            placeholder="Untitled"
          />
        </div>

        {/* Studio meta — fills the header with useful info instead of dead space */}
        <div className="mb-8 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-cue-muted">
          {sessions.length > 0 && (
            <span>{sessions.length} session{sessions.length !== 1 ? 's' : ''}</span>
          )}
          {recordings.length > 0 && (
            <>{sessions.length > 0 && <span className="text-cue-faint">·</span>}<span>{recordings.length} recording{recordings.length !== 1 ? 's' : ''}</span></>
          )}
          {totalDuration > 0 && (
            <><span className="text-cue-faint">·</span><span>{formatDuration(totalDuration)} total</span></>
          )}
          {edits.length > 0 && (
            <><span className="text-cue-faint">·</span><span>{edits.length} edit{edits.length !== 1 ? 's' : ''}</span></>
          )}
          {project?.createdAt && (
            <><span className="text-cue-faint">·</span><span>Created {formatDate(project.createdAt)}</span></>
          )}
        </div>

        {/* Start a session — the studio's primary action. Both auto-link to THIS
            studio (Record starts immediately; Schedule plans one for later). */}
        {!showStartCreating && (
          <div className="mb-10">
            <h2 className="mb-3 font-cockpit text-[11px] font-semibold uppercase tracking-wider text-cue-faint">Add to this studio</h2>
            <div className="flex flex-wrap items-stretch gap-3">
              {/* Record — solid lime, the clear primary (subtle glow for depth) */}
              <button
                onClick={handleRecordNow}
                disabled={isStartingRecording}
                className="group flex items-center gap-3 rounded-cue-lg bg-cue-lime px-5 py-3 text-cue-bg shadow-[0_8px_24px_-10px_rgba(199,240,0,0.5)] transition-[filter,transform] hover:brightness-[1.07] active:scale-[0.99] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 focus-visible:ring-offset-2 focus-visible:ring-offset-cue-bg"
              >
                <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-full bg-cue-bg/15">
                  <Video size={17} strokeWidth={2.25} />
                </span>
                <span className="text-left leading-tight">
                  <span className="block text-sm font-semibold">{isStartingRecording ? 'Starting…' : 'Record now'}</span>
                  <span className="block text-[12.5px] font-medium text-cue-bg/80">Go live or capture</span>
                </span>
              </button>
              {/* Schedule — solid surface sibling, secondary (not a thin ghost) */}
              <button
                onClick={() => { setProjectIdForSession(projectId); setCreateSessionModalOpen(true); }}
                className="group flex items-center gap-3 rounded-cue-lg border border-white/10 bg-cue-surface px-5 py-3 text-left text-cue-text transition-colors hover:border-cue-lime/30 hover:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
              >
                <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-full bg-cue-raised text-cue-lime">
                  <Clock size={17} strokeWidth={1.75} />
                </span>
                <span className="leading-tight">
                  <span className="block text-sm font-semibold">Schedule</span>
                  <span className="block text-[12.5px] text-cue-muted">Plan a time, invite guests</span>
                </span>
              </button>
              {/* Upload — add existing media. Always available (not just empty state). */}
              <button
                onClick={() => setUploadModalOpen(true)}
                className="group flex items-center gap-3 rounded-cue-lg border border-white/10 bg-cue-surface px-5 py-3 text-left text-cue-text transition-colors hover:border-cue-lime/30 hover:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
              >
                <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-full bg-cue-raised text-cue-lime">
                  <UploadIcon size={17} strokeWidth={1.75} />
                </span>
                <span className="leading-tight">
                  <span className="block text-sm font-semibold">Upload</span>
                  <span className="block text-[12.5px] text-cue-muted">Add existing media</span>
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Asset bar — one consistent row in BOTH modes (same height/border,
            toggle always top-right) so toggling never shifts the layout. Left:
            tabs (tabs mode) OR the first section's header (sections mode, so the
            toggle aligns with 'Recordings' and there's no empty band). */}
        {!showStartCreating && (
          <div className="mb-4 mt-2">
            <div className="flex min-h-[2.25rem] items-center justify-between gap-6 border-b border-white/[0.08] pb-3">
              <div className="flex items-center gap-6">
                {assetView === 'tabs' ? (
                  visibleTabs.map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id)}
                      className={`relative flex items-center gap-2.5 text-sm font-medium transition-colors ${
                        activeTab === tab.id ? 'text-cue-text' : 'text-cue-muted hover:text-cue-text'
                      }`}
                    >
                      <span className={`transition-colors ${activeTab === tab.id ? 'text-cue-lime' : 'text-cue-faint'}`}>
                        {tab.icon}
                      </span>
                      <span>{tab.label}</span>
                      {tab.isPro && <Badge tone="lime" className="px-1.5 py-0">PRO</Badge>}
                      {activeTab === tab.id && (
                        <motion.div
                          layoutId="activeTabIndicator"
                          className="absolute inset-x-0 -bottom-[13px] h-0.5 rounded-full bg-cue-lime"
                          transition={{ type: 'spring', bounce: 0.2, duration: 0.6 }}
                        />
                      )}
                    </button>
                  ))
                ) : (
                  // Sections mode: the FIRST section's header sits inline here so
                  // the toggle aligns with it. Sessions leads when present (it's
                  // the timeline); otherwise Recordings is the home.
                  sessions.length > 0 ? (
                    <button
                      onClick={() => setCollapsedSections((s) => ({ ...s, sessions: !s.sessions }))}
                      className="flex items-center gap-2.5 text-sm font-medium"
                    >
                      <ChevronDown size={16} className={`text-cue-faint transition-transform ${collapsedSections.sessions ? '-rotate-90' : ''}`} />
                      <span className="text-cue-lime"><Clock className="h-[18px] w-[18px]" strokeWidth={1.75} /></span>
                      <span className="text-cue-text">Sessions</span>
                      <span className="text-cue-faint">{sessions.length}</span>
                    </button>
                  ) : (
                    <button
                      onClick={() => setCollapsedSections((s) => ({ ...s, recordings: !s.recordings }))}
                      className="flex items-center gap-2.5 text-sm font-medium"
                    >
                      <ChevronDown size={16} className={`text-cue-faint transition-transform ${collapsedSections.recordings ? '-rotate-90' : ''}`} />
                      <span className="text-cue-lime"><Video className="h-[18px] w-[18px]" strokeWidth={1.75} /></span>
                      <span className="text-cue-text">Recordings</span>
                      <span className="text-cue-faint">{recordings.length}</span>
                    </button>
                  )
                )}
              </div>
              {viewToggle}
            </div>
          </div>
        )}

        {/* Show Start Creating or Tab Content */}
        {showStartCreating ? (
          <div className="flex items-center justify-center min-h-[calc(100vh-12rem)]">
            <StartCreatingEmptyState
              onPlan={() => setSessionModalOpen(true)}
              onRecord={handleRecordNow}
              onUpload={() => setUploadModalOpen(true)}
              onEdit={() => setActiveTab('edits')}
            />
          </div>
        ) : (
          <div className={assetView === 'sections' ? 'flex flex-col gap-10' : ''}>
            {/* Recordings — order-2 so Sessions (order-1) leads in sections mode.
                Its header is the inline bar header when there are no sessions;
                otherwise it gets its own SectionHeader below. */}
            <div className={assetView === 'sections' ? 'order-2' : ''}>
            {assetView === 'sections' && sessions.length > 0 && sectionVisible('recordings') && (
              <SectionHeader id="recordings" label="Recordings" count={recordings.length} icon={<Video className="h-[18px] w-[18px]" strokeWidth={1.75} />} collapsed={!!collapsedSections.recordings} onToggle={() => setCollapsedSections((s) => ({ ...s, recordings: !s.recordings }))} />
            )}
            {showBlock('recordings') && (() => {
                // One recording row (used inside session groups + uploads).
                const renderRecordingRow = (recording: DetailRecording) => {
                    const isExpanded = expandedRecordingId === recording.id;
                    const recReady = recording.tracks?.some((t) => t.status === 'ready');
                    const recProcessing = recording.tracks?.some((t) => t.status === 'processing');
                    // All per-recording secondary actions live in ONE ⋮ menu
                    // (rendered on the collapsed row). Defined once here so the
                    // row needn't duplicate Edit/Share/Rename buttons.
                    const menuProps = {
                      recordingId: recording.id,
                      recordingName: recording.name,
                      currentProjectId: projectId,
                      hasReadyAudioTrack: recording.tracks?.some((track) =>
                        (track.type === 'audio' || track.type === 'video') && track.status === 'ready'
                      ),
                      transcriptStatus: recording.transcriptStatus,
                      hasTranscript: !!recording.transcript,
                      onEdit: () => router.push(`/editor/${recording.id}`),
                      onRename: () => { setEditingRecordingId(recording.id); setEditedRecordingName(recording.name); },
                      onAITranslate: () => {
                        setSelectedRecordingForTranslation({ id: recording.id, name: recording.name });
                        setAiTranslateModalOpen(true);
                      },
                      onMoveToProject: async (targetProjectId: string) => {
                        try {
                          await moveRecording({ variables: { recordingId: recording.id, targetProjectId } });
                          showToast('success', 'Recording moved successfully');
                        } catch (error) {
                          logger.error('Failed to move recording:', error);
                          showToast('error', 'Failed to move recording');
                        }
                      },
                      onGenerateTranscript: async () => {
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
                      },
                      onDelete: async () => {
                        if (confirm('Are you sure you want to delete this recording?')) {
                          try {
                            await deleteRecording(recording.id);
                            await refetch();
                            showToast('success', 'Recording deleted successfully');
                          } catch {
                            showToast('error', 'Failed to delete recording');
                          }
                        }
                      },
                    };
                    return (
                  <div key={recording.id} className={`rounded-cue-lg border transition-colors ${isExpanded ? 'border-cue-lime/25 bg-cue-surface' : 'border-white/[0.08] bg-cue-surface hover:border-white/[0.16] hover:bg-white/[0.06]'}`}>
                    {/* Compact scannable row header — click to expand. A div (not
                        a button) so Edit + ⋮ can be real sibling controls. */}
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => setExpandedRecordingId(isExpanded ? null : recording.id)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpandedRecordingId(isExpanded ? null : recording.id); } }}
                      className="group flex w-full cursor-pointer items-center gap-4 px-4 py-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/30"
                    >
                      <ChevronRight size={16} className={`flex-shrink-0 text-cue-faint transition-transform ${isExpanded ? 'rotate-90 text-cue-lime' : ''}`} />
                      <span className="grid h-9 w-9 flex-shrink-0 place-items-center overflow-hidden rounded-cue bg-cue-raised text-cue-muted">
                        {recording.thumbnail ? (
                          // eslint-disable-next-line @next/next/no-img-element -- small dynamic poster frame; native img keeps the fixed box
                          <img src={recording.thumbnail.startsWith('http') ? recording.thumbnail : `${API_BASE_URL}${recording.thumbnail}`} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <Video size={16} strokeWidth={1.75} />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-cue-text transition-colors group-hover:text-cue-lime">{recording.name}</span>
                        <span className="block text-sm text-cue-muted">
                          {recording.createdAt && `${formatDate(recording.createdAt)} · `}{formatDuration(recording.duration)}
                          <span className="text-cue-faint"> · </span>{recordingOrigin(recording)}
                        </span>
                      </span>
                      {/* status */}
                      {recProcessing ? (
                        <span className="hidden items-center gap-1.5 text-xs text-cue-lime sm:flex"><Loader2 size={13} className="animate-spin" /> Processing</span>
                      ) : recReady ? (
                        <span className="hidden items-center gap-1.5 text-xs text-cue-success sm:flex"><CheckCircle2 size={13} /> Ready</span>
                      ) : null}
                      {/* One Edit + one ⋮ — the only per-recording actions */}
                      <div className="flex flex-shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <Button variant="ghost" size="sm" onClick={() => router.push(`/editor/${recording.id}`)}>
                          <Pencil size={15} /> Edit
                        </Button>
                        <RecordingDropdownMenu {...menuProps} />
                      </div>
                    </div>

                    {/* Expanded body: player + details + tracks (all existing machinery) */}
                    {isExpanded && (
                    <div className="space-y-4 border-t border-white/[0.06] p-4">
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
                            autoPlay={!!autoPlayTrackIds[selectedTrackId]}
                          />
                        );
                      })()}
                    </div>

                    {/* Title + meta. Actions (Edit + ⋮) live on the row header
                        above — not duplicated here. Click the name to rename. */}
                    <div className="max-w-md">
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
                            className="mb-1 w-full border-b-2 border-cue-lime/55 bg-transparent pb-1 text-lg font-medium text-cue-text outline-none transition-all"
                          />
                        ) : (
                          <h3
                            className="mb-1 cursor-pointer truncate text-lg font-medium text-cue-text transition-colors hover:text-cue-lime"
                            onClick={() => { setEditingRecordingId(recording.id); setEditedRecordingName(recording.name); }}
                          >
                            {recording.name}
                          </h3>
                        )}
                        <p className="text-sm text-cue-muted">
                          {recording.createdAt && `Created ${formatDate(recording.createdAt)}`} • {formatDuration(recording.duration)}
                        </p>
                      </div>
                    </div>

                    {/* Tracks Section */}
                    {recording.tracks && recording.tracks.length > 0 && (
                      <div className="w-full">
                        <h4 className="mb-3 font-display text-base font-medium tracking-tight text-cue-text">Tracks</h4>
                        <div className="space-y-2">
                          {recording.tracks
                            .filter((track) => track.hidden !== true)
                            .map((track, index: number) => (
                            <div key={track.id || index} className="flex items-center justify-between rounded-cue-lg border border-white/[0.08] bg-cue-surface p-4">
                              <div className="flex items-center gap-4">
                                <div className="grid h-16 w-16 place-items-center overflow-hidden rounded-cue bg-cue-raised">
                                  {track.thumbnail ? (
                                    // eslint-disable-next-line @next/next/no-img-element -- dynamic remote thumbnail in fixed-size box; next/image swap would change layout
                                    <img src={track.thumbnail} alt={track.name} className="h-full w-full rounded-cue object-cover" />
                                  ) : track.type === 'audio' ? (
                                    <Music size={24} className="text-cue-muted" strokeWidth={1.75} />
                                  ) : (
                                    <Video size={24} className="text-cue-muted" strokeWidth={1.75} />
                                  )}
                                </div>
                                <div className="flex-1">
                                  <h5 className="text-sm font-medium text-cue-text">{track.name || `Track ${index + 1}`}</h5>
                                  <div className="mt-1 flex items-center gap-3 text-xs text-cue-muted">
                                    <span>{formatDuration(track.duration || 0)}</span>
                                    {track.resolution && (<><span>•</span><span>{track.resolution}</span></>)}
                                    {queuePositions[track.id] ? (
                                      <><span>•</span>
                                      <span className="flex items-center gap-1.5 text-cue-warn">
                                        <Clock size={12} className="animate-pulse" />
                                        <span>Queued - Position #{queuePositions[track.id].position}</span>
                                      </span></>
                                    ) : track.status === 'processing' && (audioProgress[track.id] !== undefined || translationProgress[track.id] !== undefined) ? (
                                      <><span>•</span>
                                      <span className="flex items-center gap-2">
                                        <div className="h-1.5 w-32 overflow-hidden rounded-full bg-white/10">
                                          <div className="h-full bg-cue-lime transition-all duration-300" style={{ width: `${audioProgress[track.id] ?? translationProgress[track.id]}%` }} />
                                        </div>
                                        <span className="text-cue-lime">{audioProgress[track.id] ?? translationProgress[track.id]}%</span>
                                      </span></>
                                    ) : track.status === 'processing' ? (
                                      <><span>•</span>
                                      <span className="flex items-center gap-1.5 text-cue-lime">
                                        <Loader2 size={12} className="animate-spin" />
                                        <span>Processing...</span>
                                      </span></>
                                    ) : track.status === 'error' ? (
                                      <><span>•</span>
                                      <span className="flex items-center gap-1.5 text-cue-danger">
                                        <AlertCircle size={12} />
                                        <span>Failed</span>
                                      </span></>
                                    ) : track.status && (
                                      <><span>•</span>
                                      <span className={`flex items-center gap-1.5 ${track.status === 'ready' ? 'text-cue-success' : ''}`}>
                                        {track.status === 'ready' && <CheckCircle2 size={12} />}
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
                                    className="rounded-cue p-2 text-cue-warn transition-colors hover:bg-cue-warn/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
                                    title="Retry translation"
                                  >
                                    <RefreshCw size={18} strokeWidth={1.75} />
                                  </button>
                                )}
                                <button
                                  onClick={() => {
                                    setAutoPlayTrackIds(prev => ({ ...prev, [track.id]: true }));
                                    setSelectedTrackIds(prev => ({ ...prev, [recording.id]: track.id }));
                                    playerRefs.current[recording.id]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                                  }}
                                  disabled={track.status !== 'ready'}
                                  className={`rounded-cue p-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40 ${
                                    selectedTrackIds[recording.id] === track.id
                                      ? 'bg-cue-lime/10 text-cue-lime'
                                      : track.status === 'ready'
                                      ? 'text-cue-muted hover:bg-white/[0.06] hover:text-cue-text'
                                      : 'cursor-not-allowed text-cue-faint opacity-50'
                                  }`}
                                  title={track.status === 'ready' ? 'Play track' : 'Track not ready for playback'}
                                >
                                  <Play size={18} strokeWidth={1.75} />
                                </button>
                                <button
                                  onClick={(e) => handleDownloadTrack(track, e)}
                                  disabled={track.status !== 'ready'}
                                  className={`rounded-cue p-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40 ${
                                    track.status === 'ready'
                                      ? 'text-cue-muted hover:bg-white/[0.06] hover:text-cue-text'
                                      : 'cursor-not-allowed text-cue-faint opacity-50'
                                  }`}
                                  title={track.status === 'ready' ? 'Download track' : 'Track not ready for download'}
                                >
                                  <Download size={18} strokeWidth={1.75} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    </div>
                    )}
                    </div>
                    );
                }; // end renderRecordingRow

                // Empty studio → inviting empty state.
                if (recordings.length === 0 && sessions.length === 0) {
                  return (
                    <div className="flex flex-col items-center justify-center py-20 text-center">
                      <div className="mb-6 grid h-16 w-16 place-items-center rounded-cue-lg border border-white/[0.08] bg-cue-surface">
                        <Video size={32} className="text-cue-faint" strokeWidth={1.5} />
                      </div>
                      <h3 className="mb-2 font-display text-xl font-medium tracking-tight text-cue-text">This studio is empty</h3>
                      <p className="mb-6 max-w-sm text-sm text-cue-muted">Hit record to capture your first take, or upload a file to get started.</p>
                      <div className="flex items-center gap-3">
                        <Button onClick={handleRecordNow} disabled={isStartingRecording}>
                          <Video size={18} />
                          {isStartingRecording ? 'Starting…' : 'Record'}
                        </Button>
                        <Button variant="ghost" onClick={() => setUploadModalOpen(true)}>
                          <UploadIcon size={18} />
                          Upload
                        </Button>
                      </div>
                    </div>
                  );
                }

                // RECORDINGS — a flat list of ALL recordings (session takes +
                // uploads). When a session was opened from the Sessions view,
                // filter to it and show a dismissible chip. Each row's origin
                // (which session, or "Upload") is shown inline on the row.
                const shown = sessionFilter
                  ? recordings.filter((r) => r.sessionId === sessionFilter.id)
                  : recordings;
                return (
                  <div className="space-y-3" id="section-recordings">
                    {sessionFilter && (
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-2 rounded-full border border-cue-lime/30 bg-cue-lime/10 px-3 py-1.5 text-sm font-medium text-cue-lime">
                          Showing recordings from <span className="font-semibold">{sessionFilter.name}</span>
                          <button onClick={() => setSessionFilter(null)} aria-label="Clear filter" className="ml-0.5 text-cue-lime/70 transition-colors hover:text-cue-lime">
                            <X size={14} />
                          </button>
                        </span>
                      </div>
                    )}
                    {shown.length > 0 ? (
                      shown.map((r) => renderRecordingRow(r))
                    ) : (
                      <EmptyMedia
                        title={sessionFilter ? 'No recordings from this session' : 'No recordings yet'}
                        hint={sessionFilter ? 'This session didn’t capture anything.' : 'Record or upload to add your first take.'}
                      />
                    )}
                  </div>
                );
            })()}
            </div>

            {/* SESSIONS — peer view: the event timeline (Upcoming + Past).
                order-1 so it leads in sections mode. Its header is the inline
                bar header (sections mode) so no SectionHeader here. */}
            <div className={assetView === 'sections' ? 'order-1' : ''}>
            {showBlock('sessions') && (() => {
              const upcoming = sessions.filter((s) => s.status !== 'ended' && s.status !== 'cancelled');
              const past = sessions.filter((s) => s.status === 'ended' || s.status === 'cancelled');

              const sessionRow = (s: DetailSession) => {
                const recs = recordingsForSession(s.id);
                const guestCount = s.invitees?.length || 0;
                const isLive = s.status === 'active' || s.recordingActive;
                const isPlanned = s.status === 'scheduled' || s.status === 'waiting' || !s.status;
                const isEnded = s.status === 'ended' || s.status === 'cancelled';
                const d = formatSessionDate(s.date);
                const title = s.name?.trim() || (guestCount > 0 ? 'Live room' : 'Recording session');
                const relStart = (() => {
                  if (!isPlanned || !s.date) return '';
                  const start = new Date(s.date);
                  if (s.startTime) { const [h, m] = s.startTime.split(':').map(Number); if (!isNaN(h)) start.setHours(h, m || 0, 0, 0); }
                  const diff = start.getTime() - Date.now();
                  if (isNaN(diff)) return '';
                  // Past-due: say nothing — the Start button already conveys it.
                  if (diff < 0) return '';
                  const mins = Math.round(diff / 60000), hrs = Math.round(diff / 3600000), days = Math.round(diff / 86400000);
                  if (mins < 60) return `starts in ${Math.max(1, mins)}m`;
                  if (hrs < 24) return `starts in ${hrs}h`;
                  return `starts in ${days}d`;
                })();
                // Ended sessions open their recordings (filtered Recordings view).
                const clickable = isEnded;
                const statusLabel = isLive ? 'Live' : isEnded ? 'Ended' : 'Scheduled';
                return (
                  <div
                    key={s.id}
                    role={clickable ? 'button' : undefined}
                    tabIndex={clickable ? 0 : undefined}
                    onClick={clickable ? () => openSessionRecordings(s.id, title) : undefined}
                    onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSessionRecordings(s.id, title); } } : undefined}
                    className={`flex items-stretch overflow-hidden rounded-cue-lg border border-white/[0.08] bg-cue-surface transition-colors ${clickable ? 'cursor-pointer hover:border-white/[0.16] hover:bg-white/[0.04]' : ''}`}
                  >
                    {/* Calendar tab — date as a connected block on the left */}
                    <div className={`flex w-16 flex-none flex-col items-center justify-center border-r border-white/[0.06] leading-none ${isLive ? 'bg-cue-danger/10' : 'bg-cue-raised'}`}>
                      {isLive ? (
                        <>
                          <span className="font-cockpit text-[9px] font-semibold tracking-wider text-cue-danger">LIVE</span>
                          <span className="mt-1.5 h-2 w-2 animate-pulse rounded-full bg-cue-danger" />
                        </>
                      ) : (
                        <>
                          <span className="font-cockpit text-[9px] font-semibold tracking-wider text-cue-lime">{d.month}</span>
                          <span className="mt-0.5 font-display text-[24px] font-medium leading-none text-cue-text">{d.day}</span>
                        </>
                      )}
                    </div>
                    {/* Body */}
                    <div className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-cue-text">{title}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-sm">
                          <span className="font-medium text-cue-lime">{s.startTime}{s.endTime ? `–${s.endTime}` : ''}</span>
                          <span className="text-cue-faint">·</span>
                          <span className="text-cue-muted">{statusLabel}</span>
                          {guestCount > 0 && <><span className="text-cue-faint">·</span><span className="text-cue-muted">{guestCount} guest{guestCount !== 1 ? 's' : ''}</span></>}
                          {isEnded && <><span className="text-cue-faint">·</span><span className="text-cue-muted">{recs.length} recording{recs.length !== 1 ? 's' : ''}</span><span className="text-cue-faint">→</span></>}
                          {relStart && <><span className="text-cue-faint">·</span><span className="text-cue-muted">{relStart}</span></>}
                        </div>
                      </div>
                      {(isLive || isPlanned) && (
                        <div className="flex flex-none items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          {isPlanned && (
                            <button
                              onClick={() => setEditingSessionId(s.id)}
                              aria-label="Edit session"
                              className="grid h-8 w-8 place-items-center rounded-cue text-cue-muted transition-colors hover:bg-white/[0.06] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
                            >
                              <Pencil size={15} strokeWidth={1.75} />
                            </button>
                          )}
                          <Button variant={isLive ? 'primary' : 'subtle'} size="sm" onClick={() => handleStartSession(s.id)}>
                            <Play size={15} /> {isLive ? 'Join' : 'Start'}
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              };

              if (sessions.length === 0) {
                return <EmptyMedia title="No sessions yet" hint="Record now or schedule one above to get started." />;
              }
              return (
                <div className="space-y-6">
                  {upcoming.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="font-cockpit text-[11px] font-semibold uppercase tracking-wider text-cue-faint">Upcoming</h3>
                      {upcoming.map(sessionRow)}
                    </div>
                  )}
                  {past.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="font-cockpit text-[11px] font-semibold uppercase tracking-wider text-cue-faint">Past</h3>
                      {past.map(sessionRow)}
                    </div>
                  )}
                </div>
              );
            })()}
            </div>

            {/* Remaining sections — order-3 so they follow Sessions+Recordings. */}
            <div className={assetView === 'sections' ? 'order-3 flex flex-col gap-10' : ''}>
            {/* Made for You */}
            {assetView === 'sections' && sectionVisible('made-for-you') && (
              <SectionHeader id="made-for-you" label="Made for You" count={madeForYou.length} icon={<Sparkles className="h-[18px] w-[18px]" strokeWidth={1.75} />} collapsed={!!collapsedSections['made-for-you']} onToggle={() => setCollapsedSections((s) => ({ ...s, 'made-for-you': !s['made-for-you'] }))} />
            )}
            {showBlock('made-for-you') && (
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
                    <div className="mb-6 grid h-16 w-16 place-items-center rounded-cue-lg border border-cue-lime/20 bg-cue-lime/[0.06]">
                      <Sparkles size={32} className="text-cue-lime" strokeWidth={1.5} />
                    </div>
                    <h3 className="mb-2 font-display text-xl font-medium tracking-tight text-cue-text">No transcripts yet</h3>
                    <p className="mb-6 max-w-sm text-sm text-cue-muted">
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

            {/* Edits */}
            {assetView === 'sections' && sectionVisible('edits') && (
              <SectionHeader id="edits" label="Edits" count={edits.length} icon={<Pencil className="h-[18px] w-[18px]" strokeWidth={1.75} />} collapsed={!!collapsedSections.edits} onToggle={() => setCollapsedSections((s) => ({ ...s, edits: !s.edits }))} />
            )}
            {showBlock('edits') && (
              <div>
                {edits.length > 0 ? (
                  <div className="space-y-8">
                    {edits.map((edit) => (
                      <div key={edit.id} className="max-w-2xl">
                        <div className="overflow-hidden rounded-cue-lg border border-white/[0.08] bg-cue-surface">
                          <div className="relative aspect-video bg-black">
                            {edit.thumbnail && (
                              // eslint-disable-next-line @next/next/no-img-element -- dynamic remote thumbnail in aspect-video box; next/image swap would change layout
                              <img src={edit.thumbnail} alt={edit.name} className="h-full w-full object-cover" />
                            )}
                            <div className="absolute bottom-3 right-3 rounded bg-black/80 px-2 py-1 font-cockpit text-xs font-medium text-white backdrop-blur-sm">
                              {formatDuration(edit.duration)}
                            </div>
                          </div>
                        </div>
                        <div className="mt-4">
                          <h3 className="mb-1 text-lg font-medium text-cue-text">{edit.name}</h3>
                          <p className="text-sm text-cue-muted">{edit.createdAt && `Edited ${formatDate(edit.createdAt)}`}</p>
                        </div>
                        <div className="mt-4 flex items-center gap-3">
                          <Button variant="ghost" size="sm" onClick={() => router.push(`/editor/${edit.id}`)}>
                            <Pencil size={16} />
                            Edit
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-20 text-center">
                    <div className="mb-6 grid h-16 w-16 place-items-center rounded-cue-lg border border-white/[0.08] bg-cue-surface">
                      <Pencil size={32} className="text-cue-faint" strokeWidth={1.5} />
                    </div>
                    <h3 className="mb-2 font-display text-xl font-medium tracking-tight text-cue-text">No edits yet</h3>
                    <p className="mb-6 max-w-sm text-sm text-cue-muted">Edit your recordings to create polished content.</p>
                    <Button
                      onClick={() => recordings.length > 0 && router.push(`/editor/${recordings[0].id}`)}
                      disabled={recordings.length === 0}
                    >
                      <Pencil size={18} />
                      Start Editing
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* Exports */}
            {assetView === 'sections' && sectionVisible('exports') && (
              <SectionHeader id="exports" label="Exports" count={exports.length} icon={<FileDown className="h-[18px] w-[18px]" strokeWidth={1.75} />} collapsed={!!collapsedSections.exports} onToggle={() => setCollapsedSections((s) => ({ ...s, exports: !s.exports }))} />
            )}
            {showBlock('exports') && (
              <div>
                {exports.length > 0 ? (
                  <div className="max-w-2xl space-y-4">
                    {exports.map((exportItem) => (
                      <div key={exportItem.id} className="flex items-center justify-between rounded-cue-lg border border-white/[0.08] bg-cue-surface p-4">
                        <div className="flex items-center gap-4">
                          <div className="grid h-12 w-12 place-items-center rounded-cue bg-cue-raised">
                            <FileDown size={24} className="text-cue-muted" strokeWidth={1.75} />
                          </div>
                          <div>
                            <h3 className="text-sm font-medium text-cue-text">{exportItem.name}</h3>
                            <div className="mt-1 flex items-center gap-3 text-xs text-cue-muted">
                              <span>{exportItem.format?.toUpperCase() || 'MP4'}</span>
                              <span>•</span>
                              <span>{exportItem.resolution || 'Original'}</span>
                              <span>•</span>
                              <span className={
                                exportItem.status === 'completed' ? 'text-cue-success'
                                : exportItem.status === 'processing' ? 'text-cue-warn'
                                : exportItem.status === 'failed' ? 'text-cue-danger'
                                : 'text-cue-muted'
                              }>
                                {exportItem.status || 'Ready'}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button className="rounded-cue p-2 text-cue-muted transition-colors hover:bg-white/[0.06] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40">
                            <Download size={18} strokeWidth={1.75} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-20 text-center">
                    <div className="mb-6 grid h-16 w-16 place-items-center rounded-cue-lg border border-white/[0.08] bg-cue-surface">
                      <FileDown size={32} className="text-cue-faint" strokeWidth={1.5} />
                    </div>
                    <h3 className="mb-2 font-display text-xl font-medium tracking-tight text-cue-text">No exports yet</h3>
                    <p className="max-w-sm text-sm text-cue-muted">Your exported files will appear here.</p>
                  </div>
                )}
              </div>
            )}
            </div>
          </div>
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
        onSuccess={async () => {
          // Refetch in place (no jarring reload) and surface the new session:
          // jump to the Sessions view so the user sees what they just made.
          await refetch();
          if (assetView === 'tabs') setActiveTab('sessions');
          else setCollapsedSections((s) => ({ ...s, sessions: false }));
        }}
      />

      {/* Edit Session — same drawer as create, in edit mode */}
      {editingSessionId && (
        <CreateSessionModal
          isOpen={!!editingSessionId}
          editSessionId={editingSessionId}
          onClose={() => setEditingSessionId(null)}
          onSuccess={async () => { setEditingSessionId(null); await refetch(); }}
        />
      )}
    </DashboardShell>
  );
}
