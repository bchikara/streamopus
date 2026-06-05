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
  title?: string;
  status?: string;
  startTime?: string;
  endTime?: string;
  date?: string;
  recordingMode?: string;
  createdAt?: string;
  updatedAt?: string;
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
}

export type ProjectViewMode = 'grid' | 'list';

export type ProjectSortBy = 'lastViewed' | 'lastCreated' | 'az' | 'za';

export type ProjectTab = 'recordings' | 'made-for-you' | 'edits' | 'exports';
