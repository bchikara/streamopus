/** Shared shapes of the content export (services/contentExport/). */

export type FileKind = 'track' | 'mixed' | 'transcript' | 'edit-export' | 'clip' | 'caption' | 'writing' | 'json' | 'podcast-episode';

export type FileSource = { kind: 'object'; key: string } | { kind: 'text'; make: () => Promise<Buffer> };

export interface PlannedFile {
  /** The path inside the archive, made only by utils/contentExportRules.ts. */
  path: string;
  kind: FileKind;
  sizeBytes: number;
  source: FileSource;
  about?: { recordingId: string; recording: string; show: string };
}

/** What one export covers: the shows (a Project filter), whose posts, and whether the caller's podcasts come too. */
export interface ExportPlanScope {
  scope: 'mine' | 'workspace';
  showFilter: Record<string, unknown>;
  postFilter: Record<string, unknown>;
  podcastsOf: string | null;
}
