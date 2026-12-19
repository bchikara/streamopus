/**
 * The editor's exports: the shapes the server sends (backend
 * services/export/exportStore.ts ExportView) and the pure rules for showing
 * them: what may be offered, what will be left out, and every status in plain
 * words. No network here (that is exportsApi.ts).
 * Checked by lib/edit/__checks__/exports.check.mjs.
 */

import type { EditDoc, EditFormat } from './doc';
import { CODECS, QUALITIES, rangeText, stamp, type Codec, type EditedRange, type GifRate, type GifWidth, type Quality, type RateChoice } from './exportOptions';
import type { FileCue } from './subtitleFile';

export type ExportKind = 'video' | 'audio' | 'tracks' | 'still' | 'gif' | 'timeline';
/** A timeline for another editor (backend services/export/timelineJob.ts): FCPXML 1.10 or FCP7 XML. */
export type TimelineFormat = 'fcpxml' | 'xml';
export type ExportStatus = 'queued' | 'rendering' | 'ready' | 'error' | 'cancelled';
export type Resolution = '720p' | '1080p' | '4k';
export type AudioFormat = 'mp3' | 'wav' | 'm4a';
export type Loudness = EditDoc['audio']['loudness'];

export interface ExportFile { name: string; sizeBytes: number; personId?: string }
export interface ExportView {
  id: string; editId: string | null; recordingId: string; name: string; kind: ExportKind; format: string; resolution?: string;
  rev: number; /** Fingerprint of the document it was made from (absent on exports made before it was kept). */ docHash?: string;
  status: ExportStatus; progress: number; etaSec?: number; sizeBytes?: number; durationSec?: number; skipped?: string[]; error?: string;
  files?: ExportFile[]; loudness?: ExportLoudness; createdAt: string; readyAt?: string;
  /** Approval status (backend services/approvals/); absent on replies that do not carry it. */
  approval?: 'draft' | 'in_review' | 'changes_requested' | 'approved';
  /** Frame rate (absent: 30); only part of the edit (EDITED seconds); a still's time; a GIF's width; the preset it came from. */
  fps?: number; range?: EditedRange; at?: number; gifWidth?: number; preset?: string;
  /** Chapters written into the file, seconds of the file. */
  chapters?: Array<{ start: number; title: string }>;
  /** Captions asked for as files next to the export (SRT and VTT) and as a track inside the MP4. */
  subtitles?: { sidecar: boolean; track: boolean };
  /** A timeline export with the original media copied into it (otherwise linked for 7 days). */
  withMedia?: boolean;
  /** A video's codec and quality (absent: H.264, standard). */
  codec?: Codec; quality?: Quality;
}
/** What the finished file measures. `reached` is false when the target could not be met without distortion. */
export interface ExportLoudness { target: number; integrated: number; truePeak: number; reached?: boolean }
/** The edit as the server holds it now: its revision and its document's fingerprint (a rename changes only the first). */
export interface SavedEdit { rev: number; docHash: string }
/** The socket's nudge (`export-progress`). The list from REST is what counts. */
export interface ExportProgress { exportId: string; editId: string | null; kind: ExportKind; status: ExportStatus; progress: number; etaSec?: number; error?: string; skipped?: string[] }
/** What to make. The options after `audioFormat` are left out when not chosen, which is how every export was asked for before them. */
export interface ExportChoice {
  kind: ExportKind; resolution: Resolution; audioFormat: AudioFormat;
  rate?: RateChoice; range?: EditedRange | null; at?: number; gifRate?: GifRate; gifWidth?: GifWidth; chapters?: boolean; preset?: string;
  /** Captions as files: the edit's cues (EDITED seconds of the whole edit; the server cuts them to the part), next to the file and/or inside the MP4. */
  subtitles?: SubtitleChoice;
  /** A timeline: which file, and whether the original media is copied into the export too. */
  timelineFormat?: TimelineFormat; withMedia?: boolean;
  /** A video's codec and quality; H.264 at standard quality is not sent. */
  codec?: Codec; quality?: Quality;
  /** The show's intro and outro (backend utils/bookendRules.ts): absent or 'show' = the show's; whole audio and video exports only. */
  bookends?: 'show' | 'none' | { mode: 'custom'; intro: string | null; outro: string | null };
}

/** What the rules need to know of the take (lib/edit/api.ts EditSource fits). */
interface Media { width?: number; height?: number; hasAudio?: boolean }
export interface TakePerson { id: string; name: string; video?: Media; screen?: Media; audio?: Media; angles?: Media[] }
export interface TakeShape { audioOnly: boolean; people: TakePerson[] }

export const RESOLUTIONS: Array<{ id: Resolution; label: string }> = [{ id: '720p', label: '720p' }, { id: '1080p', label: '1080p' }, { id: '4k', label: '4K' }];
export const AUDIO_FORMATS: Array<{ id: AudioFormat; label: string; hint: string }> = [
  { id: 'mp3', label: 'MP3', hint: 'Small, plays everywhere. What podcast hosts expect.' },
  { id: 'wav', label: 'WAV', hint: 'Full quality, large. For more work in another app.' },
  { id: 'm4a', label: 'M4A', hint: 'Small, a little better than MP3 at the same size.' },
];
export const LOUDNESS: Array<{ id: Loudness; label: string; hint: string }> = [
  { id: 'off', label: 'Off', hint: 'The sound is left as loud as it was recorded.' },
  { id: '-16', label: '-16 LUFS', hint: 'The level podcast apps ask for (Apple Podcasts).' },
  { id: '-14', label: '-14 LUFS', hint: 'The level YouTube and Spotify play at.' },
];

export const isActive = (status: ExportStatus) => status === 'queued' || status === 'rendering';
export const anyActive = (list: ExportView[]) => list.some((e) => isActive(e.status));
export const percent = (progress: number) => Math.min(100, Math.max(0, Math.round(progress * 100)));

const hasPicture = (p: TakePerson, doc: EditDoc) => Boolean(p.video) && doc.people[p.id]?.hidden !== true;

/** Video needs somebody's camera on the canvas (the server answers 409 otherwise). `why` is set when it is not offered. */
export function videoOffer(take: TakeShape, doc: EditDoc): { ok: boolean; why?: string } {
  if (take.audioOnly || !take.people.some((p) => p.video)) return { ok: false, why: 'This take has sound only, so there is no video to export.' };
  if (!take.people.some((p) => hasPicture(p, doc))) return { ok: false, why: 'Everyone on camera is hidden in this edit. Show someone to export video.' };
  return { ok: true };
}

/**
 * A first guess at 4K before the server answers (GET /api/edits/:id/exports/sharpness, backend services/export/fourK.ts,
 * which also reads sizes not stored yet): every picture of someone shown, cameras, other angles and screens, is
 * 1440p or more on its short side. The take's own people only; the server's answer counts added sources too.
 */
export function offers4k(take: TakeShape, doc?: EditDoc): boolean {
  const shown = take.people.filter((p) => doc?.people[p.id]?.hidden !== true);
  const pictures = shown.flatMap((p) => [p.video, ...(p.angles ?? []), p.screen]).filter((m): m is Media => Boolean(m));
  return pictures.length > 0 && pictures.every((m) => Math.min(m.width ?? 0, m.height ?? 0) >= 1440);
}

export const TIMELINE_FORMATS: Array<{ id: TimelineFormat; label: string; hint: string }> = [
  { id: 'xml', label: 'For Premiere/Resolve (XML)', hint: 'Premiere Pro: File > Import. DaVinci Resolve reads it too.' },
  { id: 'fcpxml', label: 'For Final Cut (FCPXML)', hint: 'Final Cut Pro: File > Import > XML. DaVinci Resolve: File > Import > Timeline.' },
];

const CANVAS: Record<EditFormat, { w: number; h: number; name: string }> = {
  landscape: { w: 1920, h: 1080, name: 'Landscape 16:9' }, portrait: { w: 1080, h: 1920, name: 'Portrait 9:16' }, square: { w: 1080, h: 1080, name: 'Square 1:1' },
};
const SCALE: Record<Resolution, number> = { '720p': 2 / 3, '1080p': 1, '4k': 2 };
const even = (n: number) => Math.round(n / 2) * 2;

/** Pixels in each frame of the video export (for the size estimate). */
export function canvasPixels(format: EditFormat, resolution: Resolution): number {
  const c = CANVAS[format];
  return even(c.w * SCALE[resolution]) * even(c.h * SCALE[resolution]);
}

/** "Landscape 16:9, 1280 × 720": the picture the video export will have. */
export function canvasText(format: EditFormat, resolution: Resolution): string {
  const c = CANVAS[format];
  return `${c.name}, ${even(c.w * SCALE[resolution])} × ${even(c.h * SCALE[resolution])}`;
}

/**
 * What the edit asks for that exported files do not carry yet (the server's `skipped`, known before starting). Nothing
 * today: added layers and captions are drawn, and sound clean-up is applied to every voice in every kind of export
 * (separate tracks too). Problems found while rendering (a layer that did not load) are only known afterwards.
 */
export function willSkip(_doc: EditDoc, _kind: ExportKind): string[] {
  return [];
}

const SKIP_WORDS: Record<string, string> = {
  overlays: 'what you added on top', captions: 'captions', enhance: 'sound clean-up',
  // Found while the video was made (services/export/renderOverlays.ts).
  'scene-video': 'videos inside a scene', 'missing-media': 'an image or video that could not be loaded', web: 'a web page or widget that did not load',
};
/**
 * Things exports cannot carry yet, as opposed to something that failed to load for this one file. 'enhance' (sound
 * clean-up) is applied since 2026-11-23; it keeps its words above for exports made before then, which list it.
 */
const NOT_YET = new Set(['overlays', 'captions', 'scene-video']);
const listed = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * One or two sentences about what is left out; empty when nothing is. `done`: about a finished file, not one about
 * to be made. Separate tracks are left as recorded on purpose, so nothing there is promised for later.
 */
export function skippedText(skipped: string[] | undefined, done = false, kind: ExportKind = 'video'): string {
  const words = (skipped ?? []).map((s) => SKIP_WORDS[s]).filter(Boolean);
  if (words.length === 0) return '';
  if (kind === 'tracks') return done ? `Made without ${listed(words)}: separate tracks are left as recorded.` : `${capital(listed(words))} is not applied to separate tracks: they are left as recorded.`;
  if (done) return `Made without ${listed(words)}.${(skipped ?? []).some((k) => NOT_YET.has(k)) ? ' These are not put into exported files yet.' : ''}`;
  const plural = words.length > 1 || words[0] === 'captions';
  return `${capital(listed(words))} ${plural ? 'are' : 'is'} not included in exported files yet.`;
}

export interface PersonLine { id: string; name: string; note: string; out: boolean }

/** Who ends up in the export, one line each. In separate tracks everybody gets their own file whatever the mix says. */
export function peopleLines(take: TakeShape, doc: EditDoc, kind: ExportKind): PersonLine[] {
  return take.people.map((p) => {
    const mix = doc.people[p.id] ?? {};
    const sound = Boolean(p.audio || p.video?.hasAudio);
    if (kind === 'tracks') return { id: p.id, name: p.name, note: p.video ? 'Their own video file' : sound ? 'Their own sound file' : 'Nothing recorded', out: !p.video && !p.screen && !sound };
    const silent = mix.muted === true || mix.volume === 0 || !sound;
    const unseen = kind === 'video' && (mix.hidden === true || !p.video);
    if (kind === 'video' && mix.hidden === true && silent) return { id: p.id, name: p.name, note: 'Left out (hidden and muted)', out: true };
    if (kind === 'audio' && silent) return { id: p.id, name: p.name, note: sound ? 'Left out (muted)' : 'Left out (no sound recorded)', out: true };
    const parts = [unseen ? (mix.hidden ? 'Hidden, heard only' : 'Heard only') : '', silent ? (sound ? 'Muted, silent' : 'No sound') : ''].filter(Boolean);
    return { id: p.id, name: p.name, note: parts.join(' · ') || 'Included', out: false };
  });
}

/** "0:27", "12:05", "1:02:09". */
export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${Math.max(0, Math.round(bytes))} B`;
  if (bytes < 1e6) return `${Math.round(bytes / 1000)} KB`;
  if (bytes < 1e9) return `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;
  return `${(bytes / 1e9).toFixed(2)} GB`;
}

/** "about 3 min left". Rounded up, so it never promises less than it knows. */
export function etaText(sec: number | undefined): string {
  if (sec === undefined || !Number.isFinite(sec) || sec < 0) return '';
  if (sec < 10) return 'a few seconds left';
  if (sec < 55) return 'less than a minute left';
  const min = Math.ceil(sec / 60);
  if (min < 60) return `about ${min} min left`;
  return `about ${Math.floor(min / 60)} h ${min % 60} min left`;
}

const KIND_WORDS: Record<ExportKind, string> = { video: 'Video', audio: 'Audio', tracks: 'Separate tracks', still: 'Still frame', gif: 'GIF', timeline: 'Timeline' };
const resolutionLabel = (r: string | undefined) => RESOLUTIONS.find((x) => x.id === r)?.label ?? r ?? '';

/** "Video · 720p · MP4", "Video · 1080p · 25 fps · MP4 · 0:12 to 0:40", "Audio · MP3", "Separate tracks", "Still frame · 1080p · PNG · at 0:12.4", "GIF · 480 px · 15 fps". */
export function settingsText(e: Pick<ExportView, 'kind' | 'format' | 'resolution'> & Partial<Pick<ExportView, 'fps' | 'range' | 'at' | 'gifWidth' | 'codec' | 'quality'>>): string {
  if (e.kind === 'tracks') return [KIND_WORDS.tracks, e.codec ? CODECS.find((c) => c.id === e.codec)?.label ?? '' : '', e.codec && e.quality ? QUALITIES.find((q) => q.id === e.quality)?.label ?? '' : ''].filter(Boolean).join(' · ');
  if (e.kind === 'timeline') return [KIND_WORDS.timeline, e.format === 'xml' ? 'Premiere XML' : 'FCPXML'].join(' · ');
  const picture = e.kind === 'video' || e.kind === 'still' ? resolutionLabel(e.resolution) : e.kind === 'gif' && e.gifWidth ? `${e.gifWidth} px` : '';
  const rate = (e.kind === 'video' || e.kind === 'gif') && e.fps ? `${e.fps} fps` : '';
  const part = e.kind === 'still' && typeof e.at === 'number' ? `at ${stamp(e.at, true)}` : e.range ? rangeText(e.range) : '';
  const codec = e.kind === 'video' && e.codec ? CODECS.find((c) => c.id === e.codec)?.label ?? '' : '';
  const quality = e.kind === 'video' && e.quality ? QUALITIES.find((q) => q.id === e.quality)?.label ?? '' : '';
  return [KIND_WORDS[e.kind], picture, rate, e.kind === 'gif' ? '' : e.format.toUpperCase(), codec, quality, part].filter(Boolean).join(' · ');
}

/** The status in plain words: Waiting, Rendering 42%, about 3 min left, Ready, Could not be made: reason, Cancelled. */
export function statusText(e: Pick<ExportView, 'status' | 'progress' | 'etaSec' | 'error'>): string {
  switch (e.status) {
    case 'queued': return 'Waiting';
    case 'rendering': return [`Rendering ${percent(e.progress)}%`, etaText(e.etaSec)].filter(Boolean).join(', ');
    case 'ready': return 'Ready';
    case 'cancelled': return 'Cancelled';
    default: return `Could not be made: ${(e.error || 'The export could not be finished.').replace(/\s*Try again\.?$/i, '')}`;
  }
}

/** "-16.1 LUFS": what the finished file measures, when it is on its target. Empty when the target was not reached (`loudnessNote` says that in full). */
export const loudnessText = (l: ExportView['loudness']) => (l && Number.isFinite(l.integrated) && l.reached !== false ? `${l.integrated.toFixed(1)} LUFS` : '');

/**
 * Said when the sound could not be brought to the loudness asked for: its peaks stand too far above its level (short
 * or very dynamic recordings), and going louder would have distorted it. Empty otherwise.
 */
export const loudnessNote = (l: ExportView['loudness']) => (l && l.reached === false && Number.isFinite(l.integrated)
  ? `As loud as this recording can go without distortion: ${l.integrated.toFixed(1)} LUFS (you asked for ${l.target} LUFS).`
  : '');

/**
 * True when the export was made from a document that differs from the one saved now. Renaming the edit does not
 * make its exports out of date, and undoing back to the exported document makes them current again. An export from
 * before fingerprints were kept falls back to comparing revisions.
 */
export function isStale(e: Pick<ExportView, 'rev' | 'docHash' | 'status'>, saved: SavedEdit | null): boolean {
  if (!saved || e.status !== 'ready') return false;
  return e.docHash && saved.docHash ? e.docHash !== saved.docHash : e.rev < saved.rev;
}

/** The choice that makes this export again (same rate, same part, same frame). */
export function choiceOf(e: Pick<ExportView, 'kind' | 'format' | 'resolution'> & Partial<Pick<ExportView, 'fps' | 'range' | 'at' | 'gifWidth' | 'chapters' | 'preset' | 'withMedia' | 'codec' | 'quality'>>): ExportChoice {
  const resolution = RESOLUTIONS.some((r) => r.id === e.resolution) ? (e.resolution as Resolution) : '1080p';
  const audioFormat = AUDIO_FORMATS.some((f) => f.id === e.format) ? (e.format as AudioFormat) : 'mp3';
  const rate = e.kind === 'video' && e.fps ? (e.fps as RateChoice) : undefined;
  return {
    kind: e.kind, resolution, audioFormat, ...(rate ? { rate } : {}), ...(e.range ? { range: e.range } : {}), ...(typeof e.at === 'number' ? { at: e.at } : {}),
    ...(e.kind === 'gif' ? { gifRate: (e.fps ?? 15) as GifRate, gifWidth: (e.gifWidth ?? 480) as GifWidth } : {}), ...(e.chapters?.length ? { chapters: true } : {}), ...(e.preset ? { preset: e.preset } : {}),
    ...(e.kind === 'timeline' ? { timelineFormat: e.format === 'xml' ? 'xml' as const : 'fcpxml' as const, ...(e.withMedia ? { withMedia: true } : {}) } : {}),
    ...((e.kind === 'video' || e.kind === 'tracks') && e.codec ? { codec: e.codec } : {}), ...((e.kind === 'video' || e.kind === 'tracks') && e.quality ? { quality: e.quality } : {}),
  };
}

export interface SubtitleChoice { cues: FileCue[]; sidecar: boolean; track: boolean; language?: string }
type Body = { kind: ExportKind; timelineFormat?: TimelineFormat; withMedia?: true; resolution?: Resolution; audioFormat?: AudioFormat; fps?: RateChoice | GifRate; range?: EditedRange; at?: number; gifWidth?: GifWidth; chapters?: true; preset?: string; subtitles?: SubtitleChoice; codec?: Codec; quality?: Quality; bookends?: ExportChoice['bookends'] };

/** What to send to POST /api/edits/:id/exports. Options not chosen are not sent (30 fps, the whole edit, no chapters). */
export function bodyOf(c: ExportChoice): Body {
  const range = c.range ? { range: { from: c.range.from, to: c.range.to } } : {};
  const subtitles = c.subtitles && c.subtitles.cues.length && (c.subtitles.sidecar || (c.subtitles.track && c.kind === 'video')) ? { subtitles: c.subtitles } : {};
  const extra = { ...(c.chapters ? { chapters: true as const } : {}), ...(c.preset ? { preset: c.preset } : {}), ...subtitles, ...(c.bookends && c.bookends !== 'show' && !c.range ? { bookends: c.bookends } : {}) };
  const coded = { ...(c.codec && c.codec !== 'h264' ? { codec: c.codec } : {}), ...(c.quality && c.quality !== 'standard' ? { quality: c.quality } : {}) };
  if (c.kind === 'video') return { kind: 'video', resolution: c.resolution, ...(c.rate && c.rate !== 30 ? { fps: c.rate } : {}), ...range, ...extra, ...coded };
  if (c.kind === 'audio') return { kind: 'audio', audioFormat: c.audioFormat, ...range, ...extra };
  if (c.kind === 'still') return { kind: 'still', resolution: c.resolution, at: c.at ?? 0 };
  if (c.kind === 'gif') return { kind: 'gif', fps: c.gifRate ?? 15, gifWidth: c.gifWidth ?? 480, ...range };
  if (c.kind === 'timeline') return { kind: 'timeline', timelineFormat: c.timelineFormat ?? 'fcpxml', ...(c.withMedia ? { withMedia: true as const } : {}), ...(c.chapters ? { chapters: true as const } : {}) };
  // Separate tracks: as recorded (H.264), or in an editing codec with its quality (rec-pro-codecs).
  return { kind: 'tracks', ...(c.codec === 'prores' || c.codec === 'dnxhr' ? coded : {}) };
}

/** Why an export did not start, in words for the person. `status` 0 is no answer at all. */
export function startProblem(status: number, message?: string): string {
  if (status === 0) return 'The export did not start: no connection to Cue. Check your internet and try again.';
  if (status === 429) return /exports in progress/i.test(message ?? '') ? 'You already have 5 exports in progress. Wait for one to finish, or cancel one.' : 'Too many requests just now. Wait a minute and try again.';
  if (status === 404) return 'This edit does not exist any more.';
  if ((status === 409 || status === 400) && message) return message;
  return 'The export did not start. Try again.';
}

/** The list with a socket nudge folded in. An export that already ended is never moved back. */
export function applyProgress(list: ExportView[], p: ExportProgress): ExportView[] {
  return list.map((e) => {
    if (e.id !== p.exportId || !isActive(e.status)) return e;
    const { etaSec: _old, ...rest } = e;
    void _old;
    return {
      ...rest, status: p.status, progress: p.status === 'ready' ? 1 : Math.max(e.progress, Math.min(1, p.progress)),
      ...(p.status === 'rendering' && p.etaSec !== undefined ? { etaSec: p.etaSec } : {}), ...(p.error ? { error: p.error } : {}), ...(p.skipped ? { skipped: p.skipped } : {}),
    };
  });
}

export const POLL_MS = 4000;
/** How long until the list is asked for again; null to stop (nothing in progress, or the tab is hidden). */
export const pollDelay = (list: ExportView[], hidden: boolean): number | null => (hidden || !anyActive(list) ? null : POLL_MS);

/** Spoken progress: only when a quarter is passed, never on every tick. Empty when there is nothing new to say. */
export function progressNews(before: number, now: number): string {
  const step = (p: number) => Math.floor(percent(p) / 25);
  return step(now) > step(before) && percent(now) < 100 ? `Rendering ${step(now) * 25}%` : '';
}

/** The top-bar button's small sign: something is being made, one finished since the list was last looked at, or nothing. */
export function badgeOf(list: ExportView[], seenAt: string | null): 'working' | 'done' | null {
  if (anyActive(list)) return 'working';
  if (seenAt !== null && list.some((e) => e.status === 'ready' && (e.readyAt ?? e.createdAt) > seenAt)) return 'done';
  return null;
}

/** The newest finish in the list ('' when nothing is ready): what "seen" is set to once the list has been looked at. */
export const lastReady = (list: ExportView[]) => list.reduce((m, e) => (e.status === 'ready' && (e.readyAt ?? e.createdAt) > m ? e.readyAt ?? e.createdAt : m), '');

/** What to say aloud when the list moves from `before` to `now`: a finish, a failure, or a quarter of progress. Empty for nothing. */
export function newsOf(before: ExportView[], now: ExportView[]): string {
  for (const e of now) {
    const was = before.find((b) => b.id === e.id);
    if (!was || !isActive(was.status)) continue;
    if (e.status === 'ready') return `${settingsText(e)}: ready to download.`;
    if (e.status === 'error') return `${settingsText(e)}: ${statusText(e)}`;
    const said = e.status === 'rendering' ? progressNews(was.progress, e.progress) : '';
    if (said) return `${settingsText(e)}: ${said}`;
  }
  return '';
}

/** The furthest-along export in progress, for the button's ring. */
export function leadProgress(list: ExportView[]): number {
  return list.filter((e) => isActive(e.status)).reduce((m, e) => Math.max(m, e.progress), 0);
}

/** A person's files in a separate-tracks export, grouped under their name (ids no longer in the take keep the file name). */
export function filesByPerson(files: ExportFile[], people: Array<{ id: string; name: string }>): Array<{ person: string; files: Array<ExportFile & { index: number }> }> {
  const out: Array<{ key: string; person: string; files: Array<ExportFile & { index: number }> }> = [];
  files.forEach((f, index) => {
    const key = f.personId ?? `file-${index}`;
    const name = people.find((p) => p.id === f.personId)?.name ?? f.name.replace(/\.[a-z0-9]+$/i, '');
    const group = out.find((g) => g.key === key) ?? out[out.push({ key, person: name, files: [] }) - 1];
    group.files.push({ ...f, index });
  });
  return out.map(({ person, files: list }) => ({ person, files: list }));
}
