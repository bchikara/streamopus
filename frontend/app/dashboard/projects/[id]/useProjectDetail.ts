import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { useState, useEffect } from 'react';
import { useQuery, useMutation } from '@apollo/client/react';
import { GET_PROJECT, UPDATE_PROJECT, GET_PROJECTS, UPDATE_RECORDING, MOVE_RECORDING, GET_QUEUE_POSITIONS } from '@/lib/graphql/projects';
import { useSocket } from '@/contexts/SocketContext';
import { useToast } from '@/contexts/ToastContext';
import { useProject } from '@/contexts/ProjectContext';
import type { Project, ProjectRecording, ProjectTrack } from '@/types/project';

interface QueuePositionItem {
  recordingId: string;
  trackId?: string;
  position: number;
  queueType: 'transcription' | 'translation';
}

const getAuthHeaders = (): Record<string, string> => {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
};

export function useProjectDetail(projectId: string) {
  const { showToast } = useToast();
  const { setCurrentProject } = useProject();
  const {
    onAudioExtractionComplete,
    onAudioExtractionError,
    onAudioExtractionProgress,
    onTranscriptComplete,
    onProjectRenamed,
    onTranscriptError,
    onTranscriptProgress,
    onTranslationComplete,
    onTranslationError,
    onTranslationProgress,
    onQueuePositionUpdate,
    onTranscriptionCancelled,
    onTranslationCancelled,
  } = useSocket();

  // Progress state
  const [audioProgress, setAudioProgress] = useState<Record<string, number>>({});
  const [transcriptProgress, setTranscriptProgress] = useState<Record<string, number>>({});
  const [translationProgress, setTranslationProgress] = useState<Record<string, number>>({});

  // Queue positions state
  const [queuePositions, setQueuePositions] = useState<Record<string, { position: number; type: 'transcription' | 'translation' }>>({});

  // Project name state
  const [projectName, setProjectName] = useState('');

  // GraphQL: fetch project
  const { data, loading, error, refetch } = useQuery<{ project: Project }>(GET_PROJECT, {
    variables: { id: projectId },
    fetchPolicy: 'cache-and-network',
    skip: !projectId,
  });

  // GraphQL: fetch queue positions
  const { data: queueData } = useQuery<{ queuePositions: QueuePositionItem[] }>(GET_QUEUE_POSITIONS, {
    fetchPolicy: 'network-only',
  });

  // Mutations
  const [updateProject] = useMutation(UPDATE_PROJECT, {
    refetchQueries: [{ query: GET_PROJECT, variables: { id: projectId } }],
  });

  const [updateRecording] = useMutation(UPDATE_RECORDING, {
    refetchQueries: [{ query: GET_PROJECT, variables: { id: projectId } }],
    awaitRefetchQueries: true,
  });

  const [moveRecording] = useMutation(MOVE_RECORDING, {
    refetchQueries: [
      { query: GET_PROJECT, variables: { id: projectId } },
      { query: GET_PROJECTS },
    ],
    awaitRefetchQueries: true,
  });

  // REST: delete project
  const deleteProject = async (id: string) => {
    const response = await fetch(`${API_BASE_URL}/api/projects/${id}`, {
      method: 'DELETE',
      credentials: 'include',
      headers: getAuthHeaders(),
    });
    if (!response.ok) throw new Error('Failed to delete project');
    return response.json();
  };

  // REST: delete recording
  const deleteRecording = async (id: string) => {
    const response = await fetch(`${API_BASE_URL}/api/recordings/${id}`, {
      method: 'DELETE',
      credentials: 'include',
      headers: getAuthHeaders(),
    });
    if (!response.ok) throw new Error('Failed to delete recording');
    return response.json();
  };

  // REST: generate transcript
  const generateTranscript = async (recordingId: string) => {
    const response = await fetch(`${API_BASE_URL}/api/recordings/${recordingId}/transcript`, {
      method: 'POST',
      credentials: 'include',
      headers: getAuthHeaders(),
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({ message: 'Failed to generate transcript' }));
      throw new Error(err.message);
    }
    return response.json();
  };

  // REST: translate audio track
  const translateAudioTrack = async (recordingId: string, targetLanguage: string, voiceId: string) => {
    const response = await fetch(`${API_BASE_URL}/api/recordings/${recordingId}/translate`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ recordingId, targetLanguage, voiceId }),
    });
    if (!response.ok) throw new Error('Failed to start translation');
    return response.json();
  };

  // Sync project name and current project from query data
  useEffect(() => {
    if (error) {
      showToast('error', 'Failed to load project');
      logger.error('Project fetch error:', error);
    }
  }, [error, showToast]);

  useEffect(() => {
    if (data?.project) {
      setCurrentProject(data.project);
      setProjectName(data.project.name || 'Untitled');
    }
  }, [data, setCurrentProject]);

  // Socket: audio extraction events
  useEffect(() => {
    const cleanupComplete = onAudioExtractionComplete((data) => {
      setAudioProgress((prev) => {
        const next = { ...prev };
        delete next[data.trackId];
        return next;
      });
      showToast('success', `Audio extraction complete for ${data.track.name}`);
      refetch();
    });

    const cleanupError = onAudioExtractionError((data) => {
      logger.error('Audio extraction error:', data);
      setAudioProgress((prev) => {
        const next = { ...prev };
        delete next[data.trackId];
        return next;
      });
      showToast('error', `Audio extraction failed: ${data.error}`);
      refetch();
    });

    const cleanupProgress = onAudioExtractionProgress((data) => {
      setAudioProgress((prev) => ({ ...prev, [data.trackId]: data.progress }));
    });

    return () => {
      cleanupComplete();
      cleanupError();
      cleanupProgress();
    };
  }, [onAudioExtractionComplete, onAudioExtractionError, onAudioExtractionProgress, refetch, showToast]);

  // Socket: transcript events
  useEffect(() => {
    const cleanupComplete = onTranscriptComplete((data) => {
      setTranscriptProgress((prev) => {
        const next = { ...prev };
        delete next[data.recordingId];
        return next;
      });
      showToast('success', 'Transcript generated successfully');
      refetch();
    });

    const cleanupError = onTranscriptError((data) => {
      logger.error('Transcript error:', data);
      setTranscriptProgress((prev) => {
        const next = { ...prev };
        delete next[data.recordingId];
        return next;
      });
      showToast('error', `Transcript generation failed: ${data.error}`);
      refetch();
    });

    const cleanupProgress = onTranscriptProgress((data) => {
      setTranscriptProgress((prev) => ({ ...prev, [data.recordingId]: data.progress }));
      if (data.progress > 0) {
        setQueuePositions((prev) => {
          const next = { ...prev };
          delete next[data.recordingId];
          return next;
        });
      }
    });

    return () => {
      cleanupComplete();
      cleanupError();
      cleanupProgress();
    };
  }, [onTranscriptComplete, onTranscriptError, onTranscriptProgress, refetch, showToast]);

  // Socket: translation events
  useEffect(() => {
    const cleanupComplete = onTranslationComplete((data) => {
      setTranslationProgress((prev) => {
        const next = { ...prev };
        delete next[data.trackId];
        return next;
      });
      setQueuePositions((prev) => {
        const next = { ...prev };
        delete next[data.trackId];
        return next;
      });
      showToast('success', `Translation complete for ${data.track.name}`);
      refetch().then((result) => {
        const updatedTrack = result.data?.project?.recordings
          ?.flatMap((r: ProjectRecording) => r.tracks || [])
          ?.find((t: ProjectTrack) => t.id === data.trackId);
        if (!updatedTrack) {
          logger.error(`Track ${data.trackId} not found in refetched data`);
        }
      }).catch((err) => {
        logger.error('Refetch failed:', err);
      });
    });

    const cleanupError = onTranslationError((data) => {
      logger.error('Translation error:', data);
      setTranslationProgress((prev) => {
        const next = { ...prev };
        delete next[data.trackId];
        return next;
      });
      showToast('error', `Translation failed: ${data.error}`);
      refetch();
    });

    const cleanupProgress = onTranslationProgress((data) => {
      setTranslationProgress((prev) => ({ ...prev, [data.trackId]: data.progress }));
      if (data.progress > 0) {
        setQueuePositions((prev) => {
          const next = { ...prev };
          delete next[data.trackId];
          return next;
        });
      }
    });

    return () => {
      cleanupComplete();
      cleanupError();
      cleanupProgress();
    };
  }, [onTranslationComplete, onTranslationError, onTranslationProgress, refetch, showToast]);

  // Socket: project auto-renamed from transcript
  useEffect(() => {
    const cleanup = onProjectRenamed((data) => {
      if (data.projectId !== projectId) return;
      setProjectName(data.name);
      refetch();
    });
    return () => cleanup();
  }, [onProjectRenamed, projectId, refetch]);

  // Socket: queue position and cancellation events
  useEffect(() => {
    const cleanupQueuePosition = onQueuePositionUpdate((data) => {
      const key = data.trackId || data.recordingId;
      setQueuePositions((prev) => ({
        ...prev,
        [key]: { position: data.position, type: data.queueType },
      }));
      if (data.position > 1) {
        showToast('info', data.status);
      }
    });

    const cleanupTranscriptionCancelled = onTranscriptionCancelled((data) => {
      setTranscriptProgress((prev) => {
        const next = { ...prev };
        delete next[data.recordingId];
        return next;
      });
      setQueuePositions((prev) => {
        const next = { ...prev };
        delete next[data.recordingId];
        return next;
      });
      showToast('warning', data.message);
      refetch();
    });

    const cleanupTranslationCancelled = onTranslationCancelled((data) => {
      if (data.trackId) {
        setTranslationProgress((prev) => {
          const next = { ...prev };
          delete next[data.trackId!];
          return next;
        });
        setQueuePositions((prev) => {
          const next = { ...prev };
          delete next[data.trackId!];
          return next;
        });
      }
      showToast('warning', data.message);
      refetch();
    });

    return () => {
      cleanupQueuePosition();
      cleanupTranscriptionCancelled();
      cleanupTranslationCancelled();
    };
  }, [onQueuePositionUpdate, onTranscriptionCancelled, onTranslationCancelled, refetch, showToast]);

  // Populate queue positions from GraphQL query result
  useEffect(() => {
    if (queueData?.queuePositions) {
      const positions: Record<string, { position: number; type: 'transcription' | 'translation' }> = {};
      queueData.queuePositions.forEach((item: QueuePositionItem) => {
        const key = item.trackId || item.recordingId;
        if (key) {
          positions[key] = { position: item.position, type: item.queueType };
        }
      });
      setQueuePositions(positions);
    }
  }, [queueData]);

  return {
    data,
    loading,
    error,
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
  };
}
