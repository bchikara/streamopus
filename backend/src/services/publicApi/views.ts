import mongoose from 'mongoose';

/**
 * What the public API returns for each object: snake_case, ids as strings,
 * times as ISO 8601, and only fields that are safe to hand to an
 * integration. Never: join links or share tokens, invitee emails, stream
 * keys, storage keys, platform tokens, review links.
 */

type Id = mongoose.Types.ObjectId;
const iso = (d?: Date | null): string | null => (d ? new Date(d).toISOString() : null);
const str = (v: unknown): string | null => (v ? String(v) : null);

export interface ShowRow { _id: Id; name: string; description?: string; createdAt: Date; updatedAt: Date }
export const showView = (s: ShowRow) => ({
  id: String(s._id), object: 'show' as const, name: s.name, description: s.description ?? '', created_at: iso(s.createdAt), updated_at: iso(s.updatedAt),
});

export interface SessionRow { _id: Id; projectId?: Id; name: string; status: string; date?: Date; startTime?: string; endTime?: string; timezone?: string; startedAt?: Date; endedAt?: Date; createdAt: Date }
export const sessionView = (s: SessionRow) => ({
  id: String(s._id), object: 'session' as const, show_id: str(s.projectId), name: s.name, status: s.status,
  scheduled: { date: iso(s.date), start_time: s.startTime ?? null, end_time: s.endTime ?? null, timezone: s.timezone ?? null },
  started_at: iso(s.startedAt), ended_at: iso(s.endedAt), created_at: iso(s.createdAt),
});

export interface RecordingRow {
  _id: Id; projectId: Id; sessionId?: Id; name: string; status: string; duration?: number; transcriptStatus?: string; audioOnly?: boolean;
  recordingStartedAt?: Date; createdAt: Date; updatedAt: Date;
}
export const recordingView = (r: RecordingRow) => ({
  id: String(r._id), object: 'recording' as const, show_id: String(r.projectId), session_id: str(r.sessionId), name: r.name, status: r.status,
  duration_sec: Number(r.duration) || 0, transcript_status: r.transcriptStatus ?? 'pending', audio_only: Boolean(r.audioOnly),
  recorded_at: iso(r.recordingStartedAt), created_at: iso(r.createdAt), updated_at: iso(r.updatedAt),
});

export interface TrackRow { _id: Id; sourceType: string; sourceName: string; type: string; format: string; size: number; duration: number; width?: number; height?: number }
export const fileView = (t: TrackRow, url: string, expiresAt: Date) => ({
  id: String(t._id), object: 'file' as const, source: t.sourceType, name: t.sourceName, type: t.type, format: t.format, size_bytes: t.size || 0,
  duration_sec: t.duration || 0, ...(t.width && t.height ? { width: t.width, height: t.height } : {}), url, url_expires_at: expiresAt.toISOString(),
});

interface Word { start: number; end: number; text: string; speaker?: string }
export interface TranscriptRow {
  _id: Id; recordingId: Id; language: string; fullText: string; duration: number; words: Word[];
  speakers?: Array<{ id: string; name?: string; sameAs?: string }>; translations?: Array<{ language: string }>; generatedAt?: Date;
}
export const transcriptView = (t: TranscriptRow) => ({
  id: String(t._id), object: 'transcript' as const, recording_id: String(t.recordingId), language: t.language, duration_sec: t.duration || 0,
  text: t.fullText, speakers: (t.speakers ?? []).map((s) => ({ id: s.id, name: s.name ?? null, same_as: s.sameAs ?? null })),
  words: (t.words ?? []).map((w) => ({ start: w.start, end: w.end, text: w.text, ...(w.speaker ? { speaker: w.speaker } : {}) })),
  translations: (t.translations ?? []).map((x) => x.language), generated_at: iso(t.generatedAt),
});

export interface ClipRow {
  _id: Id; userId: Id; recordingId: Id; projectId: Id; title: string; kind?: string; startSec: number; endSec: number; adjustedStartSec?: number; adjustedEndSec?: number;
  status: string; transcript: string; score: number; reasons?: string[]; hostMarked?: boolean; aspectRatio?: string;
  moment?: { label: string; score: number; reason: string; hook?: string; scoredAt?: Date }; createdAt: Date;
}
export const clipView = (c: ClipRow & { scoreBy?: 'ai' | 'detector' }) => {
  const start = c.adjustedStartSec ?? c.startSec;
  const end = c.adjustedEndSec ?? c.endSec;
  const ai = c.scoreBy === 'ai';
  return {
    id: String(c._id), object: 'clip' as const, recording_id: String(c.recordingId), show_id: String(c.projectId), title: c.title, kind: c.kind ?? 'video',
    start_sec: start, end_sec: end, duration_sec: Math.max(0, end - start), status: c.status, transcript: c.transcript,
    score: Math.round(c.score), score_source: ai ? 'ai' : 'detector', reasons: c.reasons ?? [], host_marked: Boolean(c.hostMarked),
    moment: ai && c.moment ? { label: c.moment.label, score: c.moment.score, reason: c.moment.reason, scored_at: iso(c.moment.scoredAt) } : null,
    aspect_ratio: c.aspectRatio ?? null, created_at: iso(c.createdAt),
  };
};

export interface PostRow {
  _id: Id; platform: string; accountId: Id; accountName: string; status: string; scheduledAt?: Date | null; publishedAt?: Date; url?: string; error?: string;
  notes?: string[]; source: { kind: string; id: Id; name?: string }; recordingId?: Id; clipScore?: number; queued?: boolean;
  metrics?: { latest?: Record<string, number>; lastAt?: Date }; createdAt: Date;
  aiDisclosure?: { how: string; field?: string; required?: boolean } | null;
}
/** The AI label the post carries (services/social/aiDisclosure.ts), null when it has none. */
const aiLabel = (d: PostRow['aiDisclosure']) => (d ? { how: d.how, field: d.field ?? null, required: Boolean(d.required) } : null);
export const postView = (p: PostRow, title: string) => ({
  id: String(p._id), object: 'post' as const, platform: p.platform, account: { id: String(p.accountId), name: p.accountName }, title,
  status: p.status, scheduled_at: iso(p.scheduledAt ?? null), queued: Boolean(p.queued), published_at: iso(p.publishedAt), url: p.url ?? null,
  error: p.error ?? null, notes: p.notes ?? [], source: { kind: p.source.kind, id: String(p.source.id) }, recording_id: str(p.recordingId),
  clip_score: p.clipScore ?? null, ai_disclosure: aiLabel(p.aiDisclosure), results: p.metrics?.latest ? { ...p.metrics.latest, read_at: iso(p.metrics.lastAt) } : null, created_at: iso(p.createdAt),
});
