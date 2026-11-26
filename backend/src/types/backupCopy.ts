/**
 * The server's backup copy of each person in a take, as kept on its Recording
 * (`Recording.backupCopy`, services/backupCopy/). Times: `takeStartMs` and a
 * piece's `startMs` are server ms; `cuts` are the take's pauses on its
 * finished timeline, so a piece's place on the take can be worked out.
 */

export type BackupPieceStatus = 'recording' | 'saved' | 'failed';

export interface StoredBackupPiece {
  userId: string;
  egressId: string;
  key: string;
  startMs: number;
  status: BackupPieceStatus;
  durationSec?: number;
  size?: number;
  error?: string;
  /** Set once the person's own recording fully arrived: the file is deleted after this (REC_BACKUP_KEEP_DAYS). */
  deleteAfter?: Date;
  deleted?: boolean;
}

/** Where the backup was used for a person, shown in the Library ("Used the backup copy for Sam"). */
export interface BackupUse {
  userId: string;
  name: string;
  whole: boolean;
  stretches: Array<{ fromSec: number; toSec: number }>;
}

export interface RecordingBackupCopy {
  takeStartMs: number;
  takeEndMs?: number;
  cuts: Array<{ atSec: number; durationSec: number }>;
  pieces: StoredBackupPiece[];
  used?: BackupUse[];
}
