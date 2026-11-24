import type mongoose from 'mongoose';

/**
 * Several files of one moment imported together as one take
 * (services/multitrack/). Stored on the Recording as `multitrack`; absent on
 * every other recording.
 *
 * role: 'camera' keeps the picture and its sound, 'mic' keeps the sound only,
 * 'sync' is used to line the others up and is not part of the take (a call
 * recording that heard every remote guest).
 */
export type MultitrackRole = 'camera' | 'mic' | 'sync';

export interface IMultitrackFile {
  slot: number;
  name: string;
  size: number;
  role: MultitrackRole;
  personId: mongoose.Types.ObjectId;
  personName: string;
  /** Set when the upload arrives. */
  r2Key?: string;
  kind?: 'video' | 'audio';
  mimeType?: string;
  arrivedAt?: Date;
  /** Read from the file when syncing. */
  durationSec?: number;
  sampleRate?: number;
  audioCodec?: string;
  videoCodec?: string;
  container?: string;
  hasAudio?: boolean;
  width?: number;
  height?: number;
  fps?: number;
  /** Measured: where its 0 falls on the reference file, the rate factor, how sure. */
  found?: boolean;
  startSec?: number;
  k?: number;
  driftPpm?: number;
  confidence?: number;
  /** The slot it was matched with. */
  via?: number;
  reason?: string;
  /** By hand, on top of the measured place. */
  nudgeMs?: number;
  /** Built: its padding on the take, the factor used, the file the tracks play. */
  padSec?: number;
  appliedK?: number;
  alignedKey?: string;
  trackIds?: mongoose.Types.ObjectId[];
  /** Measured again on the built take, against the reference: 0 means the sound agrees. */
  checkMs?: number;
}

export interface IMultitrack {
  state: 'uploading' | 'syncing' | 'ready' | 'error';
  files: IMultitrackFile[];
  /** Slot of the file the others were placed on. */
  reference?: number;
  /** Goes up on every rebuild, so a new aligned file never overwrites the one being played. */
  rev: number;
  error?: string;
  syncedAt?: Date;
}
