// Project, recording (editor view), edit, and track types for ProjectContext

export type TrackType = 'audio' | 'video';

export type TrackStatus = 'processing' | 'ready' | 'error';

export interface ProjectTrack {
  id: string;
  name: string;
  type: TrackType;
  url: string;
  duration: number;
  speakerName?: string;
  status: TrackStatus;
  targetLanguage?: string;
  voiceId?: string;
}

export type ProjectRecordingStatus = 'processing' | 'ready' | 'error';

export interface ProjectRecording {
  id: string;
  projectId: string;
  sessionId?: string;
  name: string;
  duration: number;
  thumbnail?: string;
  tracks: ProjectTrack[];
  transcript?: string;
  status: ProjectRecordingStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectEdit {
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

export interface ProjectSession {
  id: string;
  name?: string;
  status?: string;
  startTime?: string;
  endTime?: string;
  date?: string;
  timezone?: string;
  createdAt?: string;
  updatedAt?: string;
}

// A recording event under a project (the "spine" of the project page).
export interface ProjectSessionSummary {
  id: string;
  name: string;
  date: string;
  startTime?: string;
  endTime?: string;
  timezone?: string;
  status?: 'scheduled' | 'waiting' | 'active' | 'ended' | 'cancelled';
  recordingActive?: boolean;
  invitees?: { email: string; role: string }[];
}

export interface Project {
  id: string;
  name: string;
  description?: string;
  thumbnail?: string;
  shareLink?: string;
  recordings: ProjectRecording[];
  edits: ProjectEdit[];
  exports: unknown[];
  recordingCount: number;
  editCount: number;
  exportCount: number;
  createdAt: string;
  updatedAt: string;
  lastViewedAt?: string;
  session?: ProjectSession;
  sessions?: ProjectSessionSummary[];
}

export type ProjectViewMode = 'grid' | 'list';

export type ProjectSortBy = 'lastViewed' | 'lastCreated' | 'az' | 'za';

export type ProjectTab = 'sessions' | 'recordings' | 'made-for-you' | 'edits' | 'exports';
