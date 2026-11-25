import fs from 'fs';
import path from 'path';
import { Track } from '../../models/Track';
import { getPresignedDownloadUrl, safeExt } from '../r2Service';
import { sourceRate } from './exportOptions';
import type { JobEnv, JobResult, LocalFile } from './exportJobs';
import { ExportError } from './inputs';
import { downloadTo } from './storage';
import { buildTimeline, fpsOf, rateFor, type MediaKind, type TimelineModel } from './timelineModel';
import { LINK_DAYS, mediaListText, type TimelineFormat } from './timelineText';
import { fcpxmlOf } from './writeFcpxml';
import { xmemlOf } from './writeXmeml';

/**
 * A timeline for another editor (kind 'timeline'): the FCPXML (Final Cut Pro, DaVinci Resolve) or
 * FCP7 XML (Premiere Pro) file, plus a media list with a 7-day download link per original file.
 *
 * Media choice: the originals can be many gigabytes, so by default they are linked, not copied: the
 * export stays a few kilobytes and is ready in seconds. "Download media" (`withMedia`) copies every
 * original into the export too, so it can be saved alongside the timeline and kept after the links
 * expire. Either way the timeline names each file and expects it in the same folder.
 */

const LINK_SEC = LINK_DAYS * 24 * 3600;
const NOTHING = 'This edit has nothing in it to export.';
const NO_MEDIA = 'This edit plays no recorded files, so there is no timeline to export.';
const DEFAULT_EXT: Record<MediaKind, string> = { video: 'mp4', audio: 'wav', still: 'jpg' };
const fileName = (s: string) => s.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Timeline';

async function storedKeys(ids: string[]): Promise<Map<string, string>> {
  const tracks = await Track.find({ _id: { $in: ids } }).select('s3Key').lean<Array<{ _id: unknown; s3Key?: string }>>();
  return new Map(tracks.filter((t) => t.s3Key).map((t) => [String(t._id), t.s3Key as string]));
}

export async function timelineJob(e: JobEnv): Promise<JobResult> {
  const format: TimelineFormat = e.timelineFormat ?? 'fcpxml';
  const ids = e.sources.flatMap((s) => [...(s.still ? [s.still.trackId] : []), ...s.people.flatMap((p) => [p.video, p.screen, p.audio, ...(p.angles ?? [])].filter((m) => m).map((m) => m?.trackId as string))]);
  const keys = await storedKeys(ids);
  const model = buildTimeline({
    doc: e.doc, sources: e.sources, rate: rateOfSources(e), name: e.name, ...(e.chapters ? { chapters: e.chapters } : {}),
    extOf: (id, kind) => { const key = keys.get(id); return key ? safeExt(key, DEFAULT_EXT[kind]) : DEFAULT_EXT[kind]; },
  });
  if (model.totalFrames === 0) throw new ExportError(NOTHING);
  if (model.media.length === 0) throw new ExportError(NO_MEDIA);
  const base = fileName(e.name);
  const timeline = path.join(e.workDir, `timeline.${format}`);
  fs.writeFileSync(timeline, format === 'fcpxml' ? fcpxmlOf(model) : xmemlOf(model));
  const links = new Map<string, string>();
  for (const m of model.media) { const key = keys.get(m.id); if (key) links.set(m.id, await getPresignedDownloadUrl(key, LINK_SEC, m.file)); }
  const list = path.join(e.workDir, 'media.txt');
  fs.writeFileSync(list, mediaListText(model, format, links, new Date()));
  const files: LocalFile[] = [
    { path: timeline, name: `${base}.${format}`, contentType: 'application/xml' },
    { path: list, name: `${base} - media links.txt`, contentType: 'text/plain' },
  ];
  e.report(0.1);
  if (e.withMedia) files.push(...await copyMedia(e, model, keys));
  e.report(1);
  return { files, durationSec: model.totalFrames / fpsOf(model.rate), skipped: [] };
}

/** The timeline's rate: the footage's, snapped to a standard one (23.976 stays 23.976). */
const rateOfSources = (e: JobEnv) => rateFor(sourceRate(e.sources));
const MIME: Record<string, string> = {
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4',
  ogg: 'audio/ogg', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
};

/** Every original, copied into the work folder under the name the timeline uses (stored with the export by runExport). */
async function copyMedia(e: JobEnv, model: TimelineModel, keys: Map<string, string>): Promise<LocalFile[]> {
  const out: LocalFile[] = [];
  for (const [i, m] of model.media.entries()) {
    const key = keys.get(m.id);
    if (!key) continue;
    const local = path.join(e.workDir, `media_${i}${path.extname(m.file)}`);
    if (!fs.existsSync(local)) await downloadTo(key, local, e.signal);
    out.push({ path: local, name: m.file, contentType: MIME[path.extname(m.file).slice(1).toLowerCase()] ?? 'application/octet-stream' });
    e.report(0.1 + 0.9 * ((i + 1) / model.media.length));
  }
  return out;
}
