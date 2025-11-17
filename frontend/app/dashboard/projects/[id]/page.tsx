'use client';

import React, { useEffect, useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter, useParams } from 'next/navigation';
import { useQuery, useMutation } from '@apollo/client/react';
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
import TranscriptViewer from '@/components/transcript/TranscriptViewer';
import AudioWaveform from '@/components/audio/AudioWaveform';
import StaticWaveform from '@/components/audio/StaticWaveform';
import { useProject } from '@/contexts/ProjectContext';
import { GET_PROJECT, UPDATE_PROJECT, DELETE_PROJECT, GET_PROJECTS, DELETE_RECORDING, UPDATE_RECORDING, MOVE_RECORDING, GET_QUEUE_POSITIONS } from '@/lib/graphql/projects';
import { GENERATE_TRANSCRIPT } from '@/lib/graphql/recordings';
import { TRANSLATE_AUDIO_TRACK } from '@/lib/graphql/aiTranslate';
import { useSession } from '@/contexts/SessionContext';
import { useToast } from '@/contexts/ToastContext';
import { useSocket } from '@/contexts/SocketContext';

// Individual recording component to avoid hook violations
function SingleRecordingView({ recording, transcriptProgress, queuePosition, onRetryTranscript }: { recording: any; transcriptProgress?: number; queuePosition?: number; onRetryTranscript?: () => void }) {
  const [playerCurrentTime, setPlayerCurrentTime] = React.useState(0);
  const [seekToFn, setSeekToFn] = React.useState<((time: number) => void) | null>(null);

  const formatDate = (dateString: string) => {
    if (!dateString) return '';
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const formatDuration = (seconds: number) => {
    if (!seconds) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const handleSeekRequest = React.useCallback((seekFn: (time: number) => void) => {
    setSeekToFn(() => seekFn);
  }, []);

  const handleWordClick = React.useCallback((timestamp: number) => {
    if (seekToFn) {
      seekToFn(timestamp);
    }
  }, [seekToFn]);

  return (
    <div className="space-y-4">
      {/* Recording Title */}
      <div>
        <h3 className="text-white font-semibold text-xl mb-1">
          {recording.name}
        </h3>
        <p className="text-gray-400 text-sm">
          {recording.createdAt && `Created ${formatDate(recording.createdAt)}`} • {formatDuration(recording.duration)}
        </p>
      </div>

      {/* 50/50 Split: Player & Transcript */}
      <div className="grid grid-cols-2 gap-6">
        {/* Left: Video Player */}
        <div className="flex flex-col">
          <MinimalMediaPlayer
            trackId={recording.tracks?.[0]?.id || ''}
            type={(recording.tracks?.[0]?.type === 'video' ? 'video' : 'audio') as 'video' | 'audio'}
            height="h-[600px]"
            onTimeUpdate={setPlayerCurrentTime}
            onSeekRequest={handleSeekRequest}
            recordingId={recording.id}
          />
        </div>

        {/* Right: Transcript */}
        <div>
          <TranscriptViewer
            recordingId={recording.id}
            transcript={recording.transcript}
            transcriptStatus={recording.transcriptStatus}
            currentTime={playerCurrentTime}
            onWordClick={handleWordClick}
            onRetryTranscript={onRetryTranscript}
            transcriptProgress={transcriptProgress}
            queuePosition={queuePosition}
          />
        </div>
      </div>
    </div>
  );
}

// Helper component to manage player-transcript sync
function RecordingWithTranscript({ recordings, transcriptProgress, queuePositions, onRetryTranscript }: { recordings: any[]; transcriptProgress: Record<string, number>; queuePositions?: Record<string, { position: number; type: 'transcription' | 'translation' }>; onRetryTranscript?: (recordingId: string) => void }) {
  return (
    <div className="space-y-8">
      {recordings.map((recording: any) => (
        <SingleRecordingView
          key={recording.id}
          recording={recording}
          transcriptProgress={transcriptProgress[recording.id]}
          queuePosition={queuePositions?.[recording.id]?.type === 'transcription' ? queuePositions[recording.id].position : undefined}
          onRetryTranscript={() => onRetryTranscript?.(recording.id)}
        />
      ))}
    </div>
  );
}

export default function ProjectDetailPage() {
  const router = useRouter();
  const params = useParams();
  const { showToast } = useToast();
  const { deleteSession, createSession, setCreateSessionModalOpen, createSessionModalOpen, setProjectIdForSession } = useSession();
  const {
    activeTab,
    setActiveTab,
    setCurrentProject,
    uploadModalOpen,
    setUploadModalOpen,
    setExportModalOpen,
    setSessionModalOpen,
  } = useProject();
  const {
    onAudioExtractionComplete,
    onAudioExtractionError,
    onAudioExtractionProgress,
    onTranscriptComplete,
    onTranscriptError,
    onTranscriptProgress,
    onTranslationComplete,
    onTranslationError,
    onTranslationProgress,
    onQueuePositionUpdate,
    onTranscriptionCancelled,
    onTranslationCancelled,
  } = useSocket();

  // State for tracking progress
  const [audioProgress, setAudioProgress] = useState<Record<string, number>>({});
  const [transcriptProgress, setTranscriptProgress] = useState<Record<string, number>>({});
  const [translationProgress, setTranslationProgress] = useState<Record<string, number>>({});

  // State for queue positions
  const [queuePositions, setQueuePositions] = useState<Record<string, { position: number; type: 'transcription' | 'translation' }>>({});

  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [createDropdownOpen, setCreateDropdownOpen] = useState(false);
  const [menuDropdownOpen, setMenuDropdownOpen] = useState(false);
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  const [aiVoiceModalOpen, setAiVoiceModalOpen] = useState(false);
  const [aiTranslateModalOpen, setAiTranslateModalOpen] = useState(false);
  const [selectedRecordingForTranslation, setSelectedRecordingForTranslation] = useState<{id: string, name: string} | null>(null);
  const [projectName, setProjectName] = useState('');
  const [isEditingName, setIsEditingName] = useState(false);
  const [editingRecordingId, setEditingRecordingId] = useState<string | null>(null);
  const [editedRecordingName, setEditedRecordingName] = useState('');
  const [recordingShareModalOpen, setRecordingShareModalOpen] = useState(false);
  const [selectedRecordingForShare, setSelectedRecordingForShare] = useState<{ id: string; name: string } | null>(null);
  const [selectedTrackIds, setSelectedTrackIds] = useState<Record<string, string>>({});
  const nameInputRef = useRef<HTMLInputElement>(null);
  const updateTimeoutRef = useRef<NodeJS.Timeout | undefined>(undefined);
  const playerRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const projectId = params.id as string;

  // Fetch project details with GraphQL
  const { data, loading, error, refetch } = useQuery<{ project: any }>(GET_PROJECT, {
    variables: { id: projectId },
    fetchPolicy: 'cache-and-network',
    skip: !projectId,
  });

  // Fetch queue positions
  const { data: queueData, refetch: refetchQueuePositions } = useQuery<{ queuePositions: any }>(GET_QUEUE_POSITIONS, {
    fetchPolicy: 'network-only', // Always fetch fresh data
  });

  // Delete project mutation
  const [deleteProject] = useMutation(DELETE_PROJECT, {
    refetchQueries: [{ query: GET_PROJECTS }],
    awaitRefetchQueries: true,
  });

  // Update project mutation
  const [updateProject] = useMutation(UPDATE_PROJECT, {
    refetchQueries: [{ query: GET_PROJECT, variables: { id: projectId } }],
  });

  // Delete recording mutation
  const [deleteRecording] = useMutation(DELETE_RECORDING, {
    refetchQueries: [{ query: GET_PROJECT, variables: { id: projectId } }],
    awaitRefetchQueries: true,
  });

  // Update recording mutation
  const [updateRecording] = useMutation(UPDATE_RECORDING, {
    refetchQueries: [{ query: GET_PROJECT, variables: { id: projectId } }],
    awaitRefetchQueries: true,
  });

  // Move recording mutation
  const [moveRecording] = useMutation(MOVE_RECORDING, {
    refetchQueries: [
      { query: GET_PROJECT, variables: { id: projectId } },
      { query: GET_PROJECTS }
    ],
    awaitRefetchQueries: true,
  });

  // Generate transcript mutation
  const [generateTranscript] = useMutation(GENERATE_TRANSCRIPT, {
    refetchQueries: [{ query: GET_PROJECT, variables: { id: projectId } }],
    awaitRefetchQueries: true,
  });

  // Translate audio track mutation
  const [translateAudioTrack] = useMutation<{ translateAudioTrack: any }>(TRANSLATE_AUDIO_TRACK, {
    refetchQueries: [{ query: GET_PROJECT, variables: { id: projectId } }],
    awaitRefetchQueries: true,
  });

  useEffect(() => {
    if (error) {
      showToast('error', 'Failed to load project');
      console.error('Project fetch error:', error);
    }
  }, [error]);

  useEffect(() => {
    if (data?.project) {
      setCurrentProject(data.project);
      setProjectName(data.project.name || 'Untitled');
    }
  }, [data]);

  // Listen for audio extraction complete events
  useEffect(() => {
    const cleanupComplete = onAudioExtractionComplete((data) => {
      console.log('🎉 Audio extraction complete on project page:', data);

      // Clear progress for this track
      setAudioProgress((prev) => {
        const newProgress = { ...prev };
        delete newProgress[data.trackId];
        return newProgress;
      });

      // Show success toast
      showToast('success', `Audio extraction complete for ${data.track.name}`);

      // Refresh project data to get updated track
      refetch();
    });

    const cleanupError = onAudioExtractionError((data) => {
      console.error('❌ Audio extraction error on project page:', data);

      // Clear progress for this track
      setAudioProgress((prev) => {
        const newProgress = { ...prev };
        delete newProgress[data.trackId];
        return newProgress;
      });

      // Show error toast
      showToast('error', `Audio extraction failed: ${data.error}`);

      // Refresh project data to get error status
      refetch();
    });

    const cleanupProgress = onAudioExtractionProgress((data) => {
      console.log(`📊 Audio extraction progress: ${data.progress}%`, data);

      // Update progress state
      setAudioProgress((prev) => ({
        ...prev,
        [data.trackId]: data.progress,
      }));
    });

    // Cleanup listeners on unmount
    return () => {
      cleanupComplete();
      cleanupError();
      cleanupProgress();
    };
  }, [onAudioExtractionComplete, onAudioExtractionError, onAudioExtractionProgress, refetch, showToast]);

  // Listen for transcript complete events
  useEffect(() => {
    const cleanupComplete = onTranscriptComplete((data) => {
      console.log('🎉 Transcript complete on project page:', data);

      // Clear progress for this recording
      setTranscriptProgress((prev) => {
        const newProgress = { ...prev };
        delete newProgress[data.recordingId];
        return newProgress;
      });

      // Show success toast
      showToast('success', 'Transcript generated successfully');

      // Refresh project data to get updated transcript
      refetch();
    });

    const cleanupError = onTranscriptError((data) => {
      console.error('❌ Transcript error on project page:', data);

      // Clear progress for this recording
      setTranscriptProgress((prev) => {
        const newProgress = { ...prev };
        delete newProgress[data.recordingId];
        return newProgress;
      });

      // Show error toast
      showToast('error', `Transcript generation failed: ${data.error}`);

      // Refresh project data to get error status
      refetch();
    });

    const cleanupProgress = onTranscriptProgress((data) => {
      console.log(`📊 Transcript progress: ${data.progress}%`, data);

      // Update progress state
      setTranscriptProgress((prev) => ({
        ...prev,
        [data.recordingId]: data.progress,
      }));

      // When processing starts (progress > 0), clear queue position
      if (data.progress > 0) {
        setQueuePositions((prev) => {
          const newPositions = { ...prev };
          delete newPositions[data.recordingId];
          console.log(`🔄 Cleared queue position for recording ${data.recordingId} - now processing`);
          return newPositions;
        });
      }
    });

    // Cleanup listeners on unmount
    return () => {
      cleanupComplete();
      cleanupError();
      cleanupProgress();
    };
  }, [onTranscriptComplete, onTranscriptError, onTranscriptProgress, refetch, showToast]);

  // Listen for translation complete events
  useEffect(() => {
    const cleanupComplete = onTranslationComplete((data) => {
      console.log('🎉 Translation complete on project page:', data);

      // Clear progress for this track
      setTranslationProgress((prev) => {
        const newProgress = { ...prev };
        delete newProgress[data.trackId];
        return newProgress;
      });

      // Clear queue position for this track
      setQueuePositions((prev) => {
        const newPositions = { ...prev };
        delete newPositions[data.trackId];
        return newPositions;
      });

      // Show success toast
      showToast('success', `Translation complete for ${data.track.name}`);

      // Force refetch to get updated track status from server
      console.log('🔄 Refetching project data from server...');
      refetch().then((result) => {
        console.log('✅ Refetch completed, new data:', {
          recordingCount: result.data?.project?.recordings?.length,
          trackStatuses: result.data?.project?.recordings?.flatMap((r: any) =>
            r.tracks?.map((t: any) => ({ id: t.id, name: t.name, status: t.status }))
          ),
        });

        // Verify the specific track was updated
        const updatedTrack = result.data?.project?.recordings
          ?.flatMap((r: any) => r.tracks || [])
          ?.find((t: any) => t.id === data.trackId);

        if (updatedTrack) {
          console.log(`✅ Track ${data.trackId} status after refetch:`, updatedTrack.status);
        } else {
          console.error(`⚠️  Track ${data.trackId} not found in refetched data`);
        }
      }).catch((error) => {
        console.error('❌ Refetch failed:', error);
      });
    });

    const cleanupError = onTranslationError((data) => {
      console.error('❌ Translation error on project page:', data);

      // Clear progress for this track
      setTranslationProgress((prev) => {
        const newProgress = { ...prev };
        delete newProgress[data.trackId];
        return newProgress;
      });

      // Show error toast
      showToast('error', `Translation failed: ${data.error}`);

      // Refresh project data to get error status
      refetch();
    });

    const cleanupProgress = onTranslationProgress((data) => {
      console.log(`📊 Translation progress: ${data.progress}%`, data);

      // Update progress state
      setTranslationProgress((prev) => ({
        ...prev,
        [data.trackId]: data.progress,
      }));

      // When processing starts (progress > 0), clear queue position
      if (data.progress > 0) {
        setQueuePositions((prev) => {
          const newPositions = { ...prev };
          delete newPositions[data.trackId];
          console.log(`🔄 Cleared queue position for track ${data.trackId} - now processing`);
          return newPositions;
        });
      }
    });

    // Cleanup listeners on unmount
    return () => {
      cleanupComplete();
      cleanupError();
      cleanupProgress();
    };
  }, [onTranslationComplete, onTranslationError, onTranslationProgress, refetch, showToast]);

  // Listen for queue position updates and cancellations
  useEffect(() => {
    const cleanupQueuePosition = onQueuePositionUpdate((data) => {
      console.log(`📊 Queue position update:`, data);

      // Update queue positions
      const key = data.trackId || data.recordingId;
      setQueuePositions((prev) => ({
        ...prev,
        [key]: {
          position: data.position,
          type: data.queueType,
        },
      }));

      // Show toast for queue position (only when position > 1 to avoid spam)
      if (data.position > 1) {
        showToast('info', data.status);
      }
    });

    const cleanupTranscriptionCancelled = onTranscriptionCancelled((data) => {
      console.log('🗑️ Transcription cancelled:', data);

      // Clear progress and queue position
      setTranscriptProgress((prev) => {
        const newProgress = { ...prev };
        delete newProgress[data.recordingId];
        return newProgress;
      });

      setQueuePositions((prev) => {
        const newPositions = { ...prev };
        delete newPositions[data.recordingId];
        return newPositions;
      });

      // Show notification
      showToast('warning', data.message);

      // Refresh project data
      refetch();
    });

    const cleanupTranslationCancelled = onTranslationCancelled((data) => {
      console.log('🗑️ Translation cancelled:', data);

      // Clear progress and queue position
      if (data.trackId) {
        setTranslationProgress((prev) => {
          const newProgress = { ...prev };
          delete newProgress[data.trackId!];
          return newProgress;
        });

        setQueuePositions((prev) => {
          const newPositions = { ...prev };
          delete newPositions[data.trackId!];
          return newPositions;
        });
      }

      // Show notification
      showToast('warning', data.message);

      // Refresh project data
      refetch();
    });

    // Cleanup listeners on unmount
    return () => {
      cleanupQueuePosition();
      cleanupTranscriptionCancelled();
      cleanupTranslationCancelled();
    };
  }, [onQueuePositionUpdate, onTranscriptionCancelled, onTranslationCancelled, refetch, showToast]);

  // Populate queue positions from GraphQL query on mount/refetch
  useEffect(() => {
    if (queueData?.queuePositions) {
      const positions: Record<string, { position: number; type: 'transcription' | 'translation' }> = {};

      queueData.queuePositions.forEach((item: any) => {
        const key = item.trackId || item.recordingId;
        if (key) {
          positions[key] = {
            position: item.position,
            type: item.queueType,
          };
        }
      });

      setQueuePositions(positions);
      console.log('📊 Queue positions loaded from server:', positions);
    }
  }, [queueData]);

  // Handle project name update with debounce
  const handleNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newName = e.target.value;
    setProjectName(newName);

    // Clear existing timeout
    if (updateTimeoutRef.current) {
      clearTimeout(updateTimeoutRef.current);
    }

    // Set new timeout for 2 seconds
    updateTimeoutRef.current = setTimeout(() => {
      updateProjectName(newName);
    }, 2000);
  };

  const handleNameBlur = () => {
    setIsEditingName(false);
    // Clear timeout and update immediately on blur
    if (updateTimeoutRef.current) {
      clearTimeout(updateTimeoutRef.current);
    }
    updateProjectName(projectName);
  };

  const updateProjectName = async (name: string) => {
    if (name && name !== data?.project?.name) {
      try {
        await updateProject({
          variables: {
            id: projectId,
            input: { name },
          },
        });
        showToast('success', 'Project name updated');
      } catch (err) {
        console.error('Failed to update project name:', err);
        showToast('error', 'Failed to update project name');
        // Revert to original name on error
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

    const recording = recordings.find((r: any) => r.id === editingRecordingId);
    console.log('Saving recording name:', {
      id: editingRecordingId,
      oldName: recording?.name,
      newName: editedRecordingName.trim(),
    });

    if (editedRecordingName.trim() !== recording?.name) {
      try {
        const result = await updateRecording({
          variables: {
            id: editingRecordingId,
            input: { name: editedRecordingName.trim() }
          }
        });
        console.log('Update result:', result);
        showToast('success', 'Recording renamed successfully');
      } catch (error) {
        console.error('Failed to rename recording:', error);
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
        // Open session creation modal to link session to existing project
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
      await deleteProject({
        variables: { id: projectId },
      });
      showToast('success', 'Project deleted successfully');
      router.push('/dashboard/projects');
    } catch (error) {
      console.error('Failed to delete project:', error);
      showToast('error', 'Failed to delete project');
    }
  };

  const handleRemoveSession = async () => {
    if (!session?.id) return;

    if (!confirm('Are you sure you want to remove this session? This action cannot be undone.')) {
      return;
    }

    try {
      await deleteSession(session.id);
      showToast('success', 'Session removed successfully');
      // Refetch project to update UI
      window.location.reload();
    } catch (error) {
      console.error('Failed to remove session:', error);
      showToast('error', 'Failed to remove session');
    }
  };

  const project = data?.project;
  const recordings = project?.recordings || [];
  const edits = project?.edits || [];
  const exports = project?.exports || [];
  const session = project?.session;

  // Debug: Log session data
  React.useEffect(() => {
    if (session) {
      console.log('Session data:', session);
      console.log('Session date:', session.date, 'Type:', typeof session.date);
    }
  }, [session]);

  const tabs = [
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
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  };

  const handleDownloadTrack = async (track: any, e: React.MouseEvent) => {
    e.stopPropagation();

    try {
      const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

      // Authentication happens automatically via cookies (credentials: 'include')
      // Backend auth middleware checks req.cookies.accessToken first
      const response = await fetch(`${API_BASE_URL}/api/stream/track/${track.id}`, {
        method: 'GET',
        credentials: 'include', // ✅ Send cookies automatically
      });

      if (!response.ok) {
        if (response.status === 401) {
          showToast('error', 'Session expired. Please log in again.');
        } else if (response.status === 403) {
          showToast('error', 'Access denied to this track.');
        } else {
          showToast('error', 'Failed to download track. Please try again.');
        }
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
    } catch (error) {
      console.error('Failed to download track:', error);
      showToast('error', 'Failed to download track. Please try again.');
    }
  };

  const formatSessionDate = (dateString: string) => {
    if (!dateString) {
      console.error('formatSessionDate: No date string provided');
      return { day: 'N/A', month: 'N/A', dayName: 'Invalid Date' };
    }

    // Convert timestamp to ISO string if it's a number
    const dateValue = typeof dateString === 'number' ? new Date(dateString).toISOString() : dateString;
    // console.log('formatSessionDate: Input:', dateString, 'Converted:', dateValue);

    const date = new Date(dateValue);

    if (isNaN(date.getTime())) {
      console.error('formatSessionDate: Invalid date:', dateString);
      return { day: 'N/A', month: 'N/A', dayName: 'Invalid Date' };
    }

    const day = date.getDate();
    const month = date.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
    const dayName = date.toLocaleDateString('en-US', { weekday: 'long' });
    return { day, month, dayName };
  };

  const getSessionStatus = (session: any) => {
    const now = new Date();
    const sessionDate = new Date(session.date);
    const [startHours, startMinutes] = session.startTime.split(':');
    const sessionStart = new Date(sessionDate);
    sessionStart.setHours(parseInt(startHours), parseInt(startMinutes));

    const [endHours, endMinutes] = session.endTime.split(':');
    const sessionEnd = new Date(sessionDate);
    sessionEnd.setHours(parseInt(endHours), parseInt(endMinutes));

    if (now >= sessionStart && now <= sessionEnd) {
      return 'Now';
    } else if (now < sessionStart) {
      const diffMinutes = Math.floor((sessionStart.getTime() - now.getTime()) / (1000 * 60));
      if (diffMinutes < 60) {
        return 'Starting soon';
      }
      return 'Upcoming';
    } else {
      return 'Ended';
    }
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
          <button
            onClick={() => router.push('/projects')}
            className="btn-secondary px-6 py-3 rounded-xl"
          >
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
            <button
              onClick={() => router.push('/dashboard/projects')}
              className="hover:text-white transition-colors"
            >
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
              <button
                onClick={() => setShareModalOpen(!shareModalOpen)}
                className="btn-secondary px-4 py-2.5 rounded-xl font-semibold"
              >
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

        {/* Session Section - Show if session exists */}
        {session && (
          <div className="mt-8">
            <h2 className="text-lg font-semibold text-white mb-4">
              Sessions (1)
            </h2>
            <div className="flex items-center gap-6 p-6 bg-white/5 backdrop-blur-sm border border-white/10 rounded-2xl hover:bg-white/10 hover:border-white/20 transition-all">
              {/* Date Badge */}
              <div className="flex flex-col items-center shrink-0 w-20">
                <div className="text-gray-500 text-xs font-medium mb-1">
                  {formatSessionDate(session.date).dayName}
                </div>
                <div className="text-white text-4xl font-bold leading-none mb-1">
                  {formatSessionDate(session.date).day}
                </div>
                <div className="text-gray-500 text-sm font-semibold">
                  {formatSessionDate(session.date).month}
                </div>
              </div>

              {/* Session Details */}
              <div className="flex-1 min-w-0">
                <h3 className="text-xl font-semibold text-white mb-2 hover:text-opus-purple-400 transition-colors">
                  {session.name}
                </h3>

                <div className="flex items-center gap-4 text-sm text-gray-400">
                  {/* Time */}
                  <div className="flex items-center gap-2">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span>
                      {session.startTime} - {session.endTime} ({session.timezone})
                    </span>
                  </div>
                </div>

                {/* Invitees */}
                <div className="flex items-center gap-2 text-sm text-gray-400 mt-2">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                  </svg>
                  <span>
                    {(session.invitees?.length || 0) === 0 ? 'No-one invited' : `${session.invitees.length} invited`}
                  </span>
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
                              onClick={() => {
                                handleRemoveSession();
                                setSessionMenuOpen(false);
                              }}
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

        {/* Tabs - Clean Design with Bottom Border */}
        {!showStartCreating && (
          <div className="mb-12 mt-8">
            <div className="flex items-center gap-8 border-b border-white/10">
              {tabs.map((tab: any) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as any)}
                  className={`relative flex items-center gap-2.5 pb-4 font-medium transition-all duration-200 ${
                    activeTab === tab.id
                      ? 'text-white'
                      : 'text-gray-400 hover:text-gray-300'
                  }`}
                >
                  {/* Icon */}
                  <span className={`transition-colors duration-200 ${
                    activeTab === tab.id
                      ? 'text-white'
                      : 'text-gray-500'
                  }`}>
                    {tab.icon}
                  </span>

                  {/* Label */}
                  <span className="text-[15px]">
                    {tab.label}
                  </span>

                  {/* Pro badge for Made for You */}
                  {tab.isPro && (
                    <span className="px-2 py-0.5 text-[10px] rounded-md font-bold bg-gradient-to-r from-yellow-500/20 to-orange-500/20 text-yellow-400 border border-yellow-500/40">
                      PRO
                    </span>
                  )}

                  {/* Active bottom border - Purple gradient */}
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
                    <p className="text-gray-400 text-sm mb-6 max-w-sm">
                      All your edits will show up here.
                    </p>
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => setSessionModalOpen(true)}
                        className="btn-primary px-6 py-3 rounded-xl flex items-center gap-2"
                      >
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z" />
                        </svg>
                        Record
                      </button>
                      <button
                        onClick={() => setUploadModalOpen(true)}
                        className="btn-secondary px-6 py-3 rounded-xl flex items-center gap-2"
                      >
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                        </svg>
                        Upload
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-8">
                    {recordings.map((recording: any) => (
                  <div key={recording.id} className="space-y-4">
                    {/* Player - Much Smaller Width */}
                    <div
                      ref={(el) => { playerRefs.current[recording.id] = el; }}
                      className="max-w-md">
                      {(() => {
                        // Get selected track or default to first track
                        const selectedTrackId = selectedTrackIds[recording.id] || recording.tracks?.[0]?.id || '';
                        const currentTrack = recording.tracks?.find((t: any) => t.id === selectedTrackId) || recording.tracks?.[0];

                        return (
                          <MinimalMediaPlayer
                            key={selectedTrackId} // Re-mount when track changes
                            trackId={selectedTrackId}
                            type={(currentTrack?.type === 'video' ? 'video' : 'audio') as 'video' | 'audio'}
                            recordingId={recording.id}
                          />
                        );
                      })()}
                    </div>

                    {/* Title, Info & Actions Row Below Player */}
                    <div className="max-w-md flex items-start justify-between gap-4">
                      {/* Title & Info */}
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
                              if (e.key === 'Escape') {
                                setEditingRecordingId(null);
                                setEditedRecordingName('');
                              }
                            }}
                            className="w-full text-white font-semibold text-lg bg-transparent outline-none border-b-2 border-opus-purple-500 pb-1 mb-1 transition-all"
                          />
                        ) : (
                          <h3
                            className="text-white font-semibold text-lg mb-1 truncate cursor-pointer hover:text-opus-purple-400 transition-colors"
                            onClick={() => {
                              setEditingRecordingId(recording.id);
                              setEditedRecordingName(recording.name);
                            }}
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
                            onClick={() => {
                              setSelectedRecordingForShare({ id: recording.id, name: recording.name });
                              setRecordingShareModalOpen(true);
                            }}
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
                              onClose={() => {
                                setRecordingShareModalOpen(false);
                                setSelectedRecordingForShare(null);
                              }}
                              recordingId={recording.id}
                              recordingName={recording.name}
                            />
                          )}
                        </div>
                        <RecordingDropdownMenu
                          recordingId={recording.id}
                          recordingName={recording.name}
                          currentProjectId={projectId}
                          hasReadyAudioTrack={recording.tracks?.some((track: any) => track.type === 'audio' && track.status === 'ready')}
                          transcriptStatus={recording.transcriptStatus}
                          hasTranscript={!!recording.transcript}
                          onEdit={() => router.push(`/editor/${recording.id}`)}
                          onRename={() => {
                            setEditingRecordingId(recording.id);
                            setEditedRecordingName(recording.name);
                          }}
                          onAITranslate={() => {
                            setSelectedRecordingForTranslation({
                              id: recording.id,
                              name: recording.name
                            });
                            setAiTranslateModalOpen(true);
                          }}
                          onMoveToProject={async (targetProjectId) => {
                            try {
                              await moveRecording({
                                variables: {
                                  recordingId: recording.id,
                                  targetProjectId: targetProjectId
                                }
                              });
                              showToast('success', 'Recording moved successfully');
                            } catch (error) {
                              console.error('Failed to move recording:', error);
                              showToast('error', 'Failed to move recording');
                            }
                          }}
                          onGenerateTranscript={async () => {
                            // Check if transcript already exists
                            if (recording.transcriptStatus === 'completed' || recording.transcript) {
                              // Navigate to Made for You tab to view existing transcript
                              setActiveTab('made-for-you');
                              showToast('success', 'Transcript is ready! Switched to Made for You view.');
                              return;
                            }

                            // Check if transcription is already in progress
                            if (recording.transcriptStatus === 'processing') {
                              setActiveTab('made-for-you');
                              showToast('info', 'Transcription is already in progress. Switched to Made for You view.');
                              return;
                            }

                            // Generate new transcript
                            try {
                              await generateTranscript({
                                variables: { recordingId: recording.id }
                              });
                              showToast('success', 'Transcription started');
                            } catch (error: any) {
                              console.error('Failed to generate transcript:', error);
                              const errorMessage = error.message || 'Failed to generate transcript';
                              showToast('error', errorMessage);
                            }
                          }}
                          onDelete={async () => {
                            if (confirm('Are you sure you want to delete this recording?')) {
                              try {
                                await deleteRecording({ variables: { id: recording.id } });
                                showToast('success', 'Recording deleted successfully');
                              } catch (error) {
                                showToast('error', 'Failed to delete recording');
                              }
                            }
                          }}
                        />
                      </div>
                    </div>

                    {/* Tracks Section - Full Width */}
                    {recording.tracks && recording.tracks.length > 0 && (
                      <div className="w-full">
                        <h4 className="text-white font-semibold text-base mb-3">Tracks</h4>
                        <div className="space-y-2">
                          {recording.tracks
                            .filter((track: any) => {
                              // Only filter out tracks explicitly marked as hidden
                              return track.hidden !== true;
                            })
                            .map((track: any, index: number) => (
                            <div
                              key={track.id || index}
                              className="glass-card rounded-lg p-4 border border-white/10 flex items-center justify-between"
                            >
                              <div className="flex items-center gap-4">
                                {/* Track Thumbnail */}
                                <div className="w-16 h-16 rounded bg-gradient-to-br from-opus-purple-600/20 to-opus-gold-500/20 flex items-center justify-center">
                                  {track.thumbnail ? (
                                    <img
                                      src={track.thumbnail}
                                      alt={track.name}
                                      className="w-full h-full object-cover rounded"
                                    />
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

                                {/* Track Info */}
                                <div className="flex-1">
                                  <h5 className="text-white font-medium text-sm">{track.name || `Track ${index + 1}`}</h5>
                                  <div className="flex items-center gap-3 text-xs text-gray-400 mt-1">
                                    <span>{formatDuration(track.duration || 0)}</span>
                                    {track.resolution && (
                                      <>
                                        <span>•</span>
                                        <span>{track.resolution}</span>
                                      </>
                                    )}
                                    {queuePositions[track.id] ? (
                                      <>
                                        <span>•</span>
                                        <span className="flex items-center gap-1">
                                          <svg className="w-3 h-3 text-yellow-400 animate-pulse" fill="currentColor" viewBox="0 0 20 20">
                                            <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-12a1 1 0 10-2 0v4a1 1 0 00.293.707l2.828 2.829a1 1 0 101.415-1.415L11 9.586V6z" clipRule="evenodd" />
                                          </svg>
                                          <span className="text-yellow-400">Queued - Position #{queuePositions[track.id].position}</span>
                                        </span>
                                      </>
                                    ) : track.status === 'processing' && (audioProgress[track.id] !== undefined || translationProgress[track.id] !== undefined) ? (
                                      <>
                                        <span>•</span>
                                        <span className="flex items-center gap-2">
                                          <div className="w-32 h-1.5 bg-white/10 rounded-full overflow-hidden">
                                            <div
                                              className="h-full bg-purple-500 transition-all duration-300"
                                              style={{ width: `${audioProgress[track.id] ?? translationProgress[track.id]}%` }}
                                            />
                                          </div>
                                          <span className="text-purple-400">{audioProgress[track.id] ?? translationProgress[track.id]}%</span>
                                        </span>
                                      </>
                                    ) : track.status === 'processing' ? (
                                      <>
                                        <span>•</span>
                                        <span className="flex items-center gap-1">
                                          <svg className="w-3 h-3 text-purple-400 animate-spin" fill="none" viewBox="0 0 24 24">
                                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                          </svg>
                                          <span className="text-purple-400">Processing...</span>
                                        </span>
                                      </>
                                    ) : track.status === 'error' ? (
                                      <>
                                        <span>•</span>
                                        <span className="flex items-center gap-1">
                                          <svg className="w-3 h-3 text-red-400" fill="currentColor" viewBox="0 0 20 20">
                                            <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
                                          </svg>
                                          <span className="text-red-400">Failed</span>
                                        </span>
                                      </>
                                    ) : track.status && (
                                      <>
                                        <span>•</span>
                                        <span className="flex items-center gap-1">
                                          {track.status === 'ready' ? (
                                            <svg className="w-3 h-3 text-green-400" fill="currentColor" viewBox="0 0 20 20">
                                              <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                                            </svg>
                                          ) : null}
                                          {track.status}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Action Buttons */}
                              <div className="flex items-center gap-2">
                                {/* Retry Button - Show for failed translation tracks */}
                                {track.status === 'error' && track.name.includes('(') && (
                                  <button
                                    onClick={async () => {
                                      // This is a translation track - retry it using stored parameters
                                      try {
                                        console.log('Retrying translation for track:', track.id, track.name);

                                        // Check if transcript exists
                                        if (!recording.transcript && recording.transcriptStatus !== 'completed') {
                                          showToast('info', 'Generating transcript first...');

                                          // Generate transcript first
                                          await generateTranscript({
                                            variables: { recordingId: recording.id }
                                          });

                                          showToast('success', 'Transcript generation started. Translation will begin after.');
                                        } else {
                                          // Transcript exists, retry translation directly
                                          // Check if we have stored parameters (targetLanguage and voiceId)
                                          if (track.targetLanguage && track.voiceId) {
                                            console.log('Using stored translation parameters:', {
                                              targetLanguage: track.targetLanguage,
                                              voiceId: track.voiceId
                                            });

                                            showToast('info', 'Retrying translation...');

                                            // Call translation mutation directly with stored parameters
                                            const { data } = await translateAudioTrack({
                                              variables: {
                                                input: {
                                                  recordingId: recording.id,
                                                  targetLanguage: track.targetLanguage,
                                                  voiceId: track.voiceId,
                                                },
                                              },
                                            });

                                            if (data?.translateAudioTrack?.success) {
                                              showToast('success', 'Translation restarted! Check the track progress.');
                                            } else {
                                              throw new Error(data?.translateAudioTrack?.message || 'Failed to retry translation');
                                            }
                                          } else {
                                            // No stored parameters, fallback to opening modal
                                            console.warn('No stored translation parameters found, opening modal');
                                            setSelectedRecordingForTranslation({
                                              id: recording.id,
                                              name: recording.name
                                            });
                                            setAiTranslateModalOpen(true);
                                          }
                                        }
                                      } catch (error: any) {
                                        console.error('Failed to retry translation:', error);
                                        showToast('error', error.message || 'Failed to retry translation');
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

                                {/* Play Button */}
                                <button
                                  onClick={() => {
                                    setSelectedTrackIds(prev => ({
                                      ...prev,
                                      [recording.id]: track.id
                                    }));
                                    // Scroll to this recording's player
                                    playerRefs.current[recording.id]?.scrollIntoView({
                                      behavior: 'smooth',
                                      block: 'start'
                                    });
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

                                {/* Download Button */}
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
                {recordings.filter((r: any) =>
                  r.transcript ||
                  r.transcriptStatus === 'completed' ||
                  r.transcriptStatus === 'processing' ||
                  r.transcriptStatus === 'error' ||
                  queuePositions[r.id]?.type === 'transcription' || // Include recordings queued for transcription
                  r.tracks?.some((t: any) => t.status === 'error' && t.name.includes('(')) // Include recordings with failed translation tracks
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
                    recordings={recordings.filter((r: any) =>
                      r.transcript ||
                      r.transcriptStatus === 'completed' ||
                      r.transcriptStatus === 'processing' ||
                      r.transcriptStatus === 'error' ||
                      queuePositions[r.id]?.type === 'transcription' || // Include recordings queued for transcription
                      r.tracks?.some((t: any) => t.status === 'error' && t.name.includes('(')) // Include recordings with failed translation tracks
                    )}
                    transcriptProgress={transcriptProgress}
                    queuePositions={queuePositions}
                    onRetryTranscript={async (recordingId: string) => {
                      try {
                        console.log('Retrying transcript for recording:', recordingId);
                        await generateTranscript({
                          variables: { recordingId }
                        });
                        showToast('success', 'Transcription restarted');
                        // Clear error status immediately
                        setTranscriptProgress((prev) => {
                          const newProgress = { ...prev };
                          delete newProgress[recordingId];
                          return newProgress;
                        });
                      } catch (error: any) {
                        console.error('Failed to retry transcript:', error);
                        const errorMessage = error.message || 'Failed to restart transcription';
                        showToast('error', errorMessage);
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
                    {edits.map((edit: any) => (
                      <div key={edit.id} className="max-w-2xl">
                        <div className="glass-card rounded-xl overflow-hidden border border-white/10">
                          <div className="relative aspect-video bg-black">
                            {edit.thumbnail && (
                              <img
                                src={edit.thumbnail}
                                alt={edit.name}
                                className="w-full h-full object-cover"
                              />
                            )}
                            <div className="absolute bottom-3 right-3 px-2 py-1 bg-black/80 text-white text-xs font-medium rounded">
                              {formatDuration(edit.duration)}
                            </div>
                          </div>
                        </div>

                        <div className="mt-4">
                          <h3 className="text-white font-semibold text-lg mb-1">
                            {edit.name}
                          </h3>
                          <p className="text-gray-400 text-sm">
                            {edit.createdAt && `Edited ${formatDate(edit.createdAt)}`}
                          </p>
                        </div>

                        <div className="flex items-center gap-3 mt-4">
                          <button
                            onClick={() => router.push(`/editor/${edit.id}`)}
                            className="btn-secondary px-4 py-2 rounded-xl flex items-center gap-2"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                            </svg>
                            Edit
                          </button>
                          <button
                            onClick={() => setShareModalOpen(true)}
                            className="btn-secondary px-4 py-2 rounded-xl flex items-center gap-2"
                          >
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
                    <p className="text-gray-400 text-sm mb-6 max-w-sm">
                      Edit your recordings to create polished content.
                    </p>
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
                    {exports.map((exportItem: any) => (
                      <div
                        key={exportItem.id}
                        className="glass-card rounded-lg p-4 border border-white/10 flex items-center justify-between"
                      >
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
                                exportItem.status === 'completed'
                                  ? 'text-green-400'
                                  : exportItem.status === 'processing'
                                  ? 'text-yellow-400'
                                  : exportItem.status === 'failed'
                                  ? 'text-red-400'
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
                    <p className="text-gray-400 text-sm max-w-sm">
                      Your exported files will appear here.
                    </p>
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
        <UploadModal
          isOpen={uploadModalOpen}
          onClose={() => setUploadModalOpen(false)}
          projectId={project.id}
        />
      )}

      {/* AI Voice Modal */}
      {project && (
        <AIVoiceModal
          isOpen={aiVoiceModalOpen}
          onClose={() => setAiVoiceModalOpen(false)}
          projectId={project.id}
          onRecordingCreated={() => {
            // Refetch project data to show new recording
            window.location.reload();
          }}
        />
      )}

      {/* AI Translate Modal */}
      {selectedRecordingForTranslation && (
        <AITranslateModal
          isOpen={aiTranslateModalOpen}
          onClose={() => {
            setAiTranslateModalOpen(false);
            setSelectedRecordingForTranslation(null);
          }}
          recordingId={selectedRecordingForTranslation.id}
          recordingName={selectedRecordingForTranslation.name}
          onTranslationComplete={() => {
            // Refetch project data to show new translated audio track
            window.location.reload();
          }}
        />
      )}

      {/* Create Session Modal */}
      <CreateSessionModal
        isOpen={createSessionModalOpen}
        onClose={() => setCreateSessionModalOpen(false)}
        onSuccess={() => {
          showToast('success', 'Session created and linked to project');
          window.location.reload();
        }}
      />
    </DashboardLayout>
  );
}

// Start Creating Empty State Component (Riverside-style)
function StartCreatingEmptyState({
  onPlan,
  onRecord,
  onUpload,
  onEdit,
}: {
  onPlan: () => void;
  onRecord: () => void;
  onUpload: () => void;
  onEdit: () => void;
}) {
  const actions = [
    {
      icon: (
        <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
      ),
      title: 'Plan',
      description: 'Schedule and invite guests.',
      onClick: onPlan,
    },
    {
      icon: (
        <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
        </svg>
      ),
      title: 'Record',
      description: 'Record or live stream.',
      onClick: onRecord,
    },
    {
      icon: (
        <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
        </svg>
      ),
      title: 'Upload',
      description: 'Edit and transcribe files.',
      onClick: onUpload,
    },
    {
      icon: (
        <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
        </svg>
      ),
      title: 'Edit',
      description: 'Create clips and episodes.',
      onClick: onEdit,
    },
    {
      icon: (
        <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
        </svg>
      ),
      title: 'AI Voice',
      description: 'Convert text to speech.',
      onClick: () => {},
    },
  ];

  return (
    <div className="py-12">
      {/* Header with avatar image placeholders */}
      <div className="text-center mb-12">
        <div className="flex items-center justify-center gap-4 mb-6">
          <div className="w-24 h-24 rounded-2xl bg-gradient-to-br from-opus-purple-600/30 to-opus-gold-500/30 border border-white/10" />
          <div className="w-24 h-24 rounded-2xl bg-gradient-to-br from-blue-600/30 to-cyan-600/30 border border-white/10" />
        </div>
        <h2 className="text-3xl font-bold text-white mb-3">Start creating</h2>
        <p className="text-gray-400 text-lg">
          Record something, dive into editing or upload files to use here.
        </p>
      </div>

      {/* Action Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4 max-w-6xl mx-auto">
        {actions.map((action, index) => (
          <motion.button
            key={action.title}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: index * 0.1 }}
            onClick={action.onClick}
            className="group relative p-6 rounded-2xl bg-white/5 border border-white/10 hover:bg-white/10 hover:border-opus-purple-500/50 transition-all text-left"
          >
            <div className="mb-4 text-gray-400 group-hover:text-opus-purple-400 transition-colors">
              {action.icon}
            </div>
            <h3 className="text-white font-semibold text-lg mb-2">{action.title}</h3>
            <p className="text-gray-400 text-sm">{action.description}</p>
          </motion.button>
        ))}
      </div>
    </div>
  );
}

