import mongoose from 'mongoose';
import { Recording } from '../models/Project';
import { Transcript, type ISpeakerEntry } from '../models/Transcript';
import { buildEditSource, type OwnedRecording } from './editSource';
import { storedSubject } from './footage/store';
import {
  faceCropKeys, matchSpeakers, peopleSeen, speakerCropKeys, stageSeats, talksFromWords, windowOf,
  type CropKey, type SpokenWord, type Talk,
} from '../utils/clipFollow';
import type { SubjectSample } from '../utils/keepInFrame';
import type { Speakers } from '../utils/autoFrame';
import { ASPECTS, FOLLOW_ASPECTS, type AspectId } from '../utils/platformFormats';
import { logger } from '../utils/logger';

/**
 * What Follow the speaker can do for a clip's source picture, read once per
 * review or render (pure rules in utils/clipFollow.ts):
 *
 *  - 'speakers': the take's program file (the studio's own composite, a wide
 *    shot of everyone) with at least two people. Seats are where the studio's
 *    grid puts each person on the 16:9 stage (export/peopleLayout, people in
 *    the take's order); who talks when is the per-person transcript (each word
 *    is labelled with the person whose own mic it came from).
 *  - 'faces': one wide camera or uploaded file where the face finder (Keep in
 *    frame, services/footage/subject.ts) usually sees two or more people.
 *    There is no reliable link from a voice to a face here, so the crop keeps
 *    the main face in frame, or both when they fit (the editor's calm follow).
 *  - 'none': one person, or nothing to go on: the fixed crop.
 */

export type FollowSource = 'speakers' | 'faces' | 'none';
export interface FollowPlan {
  from: FollowSource;
  people: number;
  /** Keys over the whole take, SOURCE seconds; empty for a shape that does not follow. */
  keysFor: (aspect: AspectId, srcW: number, srcH: number) => CropKey[];
  /** Who talks when and where they sit, for Auto-frame faces to frame the speaker's face ('speakers' only). */
  speakers?: Speakers;
  /** Each person's own camera file (person id -> track id), for the two-speaker split screen ('speakers' only). */
  cameras?: Record<string, string>;
}

interface SourceTrackLike { _id: unknown; recordingId: unknown; sourceType?: string; s3Key?: string; duration?: number }

const NONE: FollowPlan = { from: 'none', people: 0, keysFor: () => [] };
/** A label merged into another one ("same person") reads as that one. */
export function resolveLabels<W extends { speaker?: string }>(words: W[], speakers: ISpeakerEntry[]): W[] {
  const root = (label: string): string => {
    let at = label;
    for (let hop = 0; hop <= speakers.length; hop++) {
      const next = speakers.find((s) => s.id === at)?.sameAs;
      if (!next) break;
      at = next;
    }
    return at;
  };
  return words.map((w) => (w.speaker ? { ...w, speaker: root(w.speaker) } : w));
}

async function speakerPlan(recordingId: string): Promise<FollowPlan> {
  const recording = await Recording.findById(recordingId)
    .select('projectId sessionId name duration audioOnly transcriptId participants').lean<OwnedRecording>();
  if (!recording) return NONE;
  const source = await buildEditSource(recording);
  const withVideo = source.people.filter((p) => p.video);
  const people = withVideo.map((p) => ({ id: p.id, name: p.name }));
  const cameras = Object.fromEntries(withVideo.map((p) => [p.id, p.video?.trackId ?? '']).filter(([, t]) => t));
  if (people.length < 2) return NONE;
  const transcript = await Transcript.findOne({ recordingId }).select('words speakers')
    .lean<{ words?: SpokenWord[]; speakers?: ISpeakerEntry[] }>();
  const words = resolveLabels(transcript?.words ?? [], transcript?.speakers ?? []);
  const labels = Array.from(new Set(words.map((w) => w.speaker).filter((s): s is string => Boolean(s))));
  const talks: Talk[] = talksFromWords(words, matchSpeakers(labels, people));
  if (new Set(talks.map((t) => t.person)).size < 2) return { ...NONE, people: people.length };
  const seats = stageSeats(people.map((p) => p.id));
  return {
    from: 'speakers',
    people: people.length,
    speakers: { talks, seats },
    cameras,
    keysFor: (aspect, srcW, srcH) => (FOLLOW_ASPECTS.includes(aspect)
      ? speakerCropKeys(talks, seats, windowOf(srcW, srcH, ASPECTS[aspect].w, ASPECTS[aspect].h)) : []),
  };
}

async function facePlan(track: SourceTrackLike): Promise<FollowPlan> {
  if (!track.s3Key) return NONE;
  const stored = await storedSubject({
    _id: track._id as mongoose.Types.ObjectId, recordingId: track.recordingId as mongoose.Types.ObjectId, s3Key: track.s3Key, duration: track.duration,
  });
  if (!stored?.samples.length) return NONE;
  const samples: SubjectSample[] = stored.samples.map(([t, faces, m]) => ({ t, faces, ...(m ? { motion: m } : {}) }));
  const people = peopleSeen(samples);
  if (people < 2) return { ...NONE, people };
  return {
    from: 'faces',
    people,
    keysFor: (aspect, srcW, srcH) => (FOLLOW_ASPECTS.includes(aspect)
      ? faceCropKeys(samples, windowOf(srcW, srcH, ASPECTS[aspect].w, ASPECTS[aspect].h)) : []),
  };
}

/** The follow plan for a clip's source track; 'none' when it cannot follow or reading it fails. */
export async function followPlanFor(track: SourceTrackLike | null): Promise<FollowPlan> {
  if (!track) return NONE;
  try {
    return track.sourceType === 'program' ? await speakerPlan(String(track.recordingId)) : await facePlan(track);
  } catch (error) {
    logger.warn('Clip follow plan unavailable', { recordingId: String(track.recordingId), error: (error as Error).message });
    return NONE;
  }
}
