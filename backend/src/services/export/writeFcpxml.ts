import { canDrop, escapeXml as x, fcpTime, frameDuration, mediaFrames, srcRange, type TimelineClip, type TimelineMedia, type TimelineModel } from './timelineModel';

/**
 * FCPXML 1.10 (Final Cut Pro 10.6+, DaVinci Resolve 17+) from a timeline model. Pure (checked by
 * __checks__/export-timeline.check.ts).
 *
 * Shape: one project whose primary storyline is a single gap as long as the edit; every clip is
 * connected to it on its own lane (video lanes 1, 2, ...; sound lanes -1, -2, ...), so a person's lane
 * keeps a hole wherever another source plays. A camera file whose sound is that person's sound is
 * used for its picture on the video lane and for its sound on the sound lane (`srcEnable`). Speed,
 * reverse and freeze frames are a `timeMap` (local time to file time, linear). Chapters are
 * chapter markers, the edit's own markers plain markers. Media is referenced next to the timeline
 * file by name (relative URL), so keeping the downloaded files in the same folder links them; an
 * editor that cannot find one shows it offline and Relink finds it by name.
 */

const FORMAT_ID = 'r1';
const assetId = (i: number) => `r${i + 2}`;
const db = (gain: number) => `${(20 * Math.log10(gain)).toFixed(2)}dB`;

function assetXml(m: TimelineMedia, i: number, model: TimelineModel): string {
  const duration = m.kind === 'still' ? '0s' : fcpTime(mediaFrames(m, model), model.rate);
  const audio = m.hasAudio ? ' hasAudio="1" audioSources="1" audioChannels="2" audioRate="48000"' : '';
  const video = m.hasVideo ? ` hasVideo="1" format="${FORMAT_ID}"` : '';
  return `    <asset id="${assetId(i)}" name="${x(m.name)}" start="0s" duration="${duration}"${video}${audio}>\n      <media-rep kind="original-media" src="./${x(encodeURIComponent(m.file))}"/>\n    </asset>`;
}

function timeMapXml(c: TimelineClip, model: TimelineModel): string {
  const r = srcRange(c);
  const from = c.rate < 0 ? r.hi : r.lo;
  const to = c.rate === 0 ? r.lo : c.rate < 0 ? r.lo : r.hi;
  return `        <timeMap>\n          <timept time="0s" value="${fcpTime(from, model.rate)}" interp="linear"/>\n          <timept time="${fcpTime(c.frames, model.rate)}" value="${fcpTime(to, model.rate)}" interp="linear"/>\n        </timeMap>`;
}

function clipXml(c: TimelineClip, lane: number, kind: 'video' | 'audio', ids: Map<string, string>, media: Map<string, TimelineMedia>, model: TimelineModel): string {
  const m = media.get(c.media) as TimelineMedia;
  const timed = c.rate !== 1;
  const start = timed ? '0s' : fcpTime(c.srcIn, model.rate);
  const common = `ref="${ids.get(c.media)}" lane="${lane}" offset="${fcpTime(c.start, model.rate)}" name="${x(c.name)}" start="${start}" duration="${fcpTime(c.frames, model.rate)}"${c.enabled ? '' : ' enabled="0"'}`;
  const inner = [timed ? timeMapXml(c, model) : '', kind === 'audio' && c.gain !== 1 ? `        <adjust-volume amount="${db(c.gain)}"/>` : ''].filter(Boolean);
  if (m.kind === 'still') return `      <video ${common}${inner.length ? `>\n${inner.join('\n')}\n      </video>` : '/>'}`;
  const enable = m.hasVideo && m.hasAudio ? ` srcEnable="${kind}"` : '';
  const tag = `asset-clip ${common}${enable}${m.hasVideo ? ` format="${FORMAT_ID}"` : ''}`;
  return inner.length ? `      <${tag}>\n${inner.join('\n')}\n      </asset-clip>` : `      <${tag}/>`;
}

export function fcpxmlOf(model: TimelineModel): string {
  const r = model.rate;
  const [n, d] = frameDuration(r);
  const media = new Map(model.media.map((m) => [m.id, m]));
  const ids = new Map(model.media.map((m, i) => [m.id, assetId(i)]));
  const total = fcpTime(model.totalFrames, r);
  const tc = canDrop(r) ? 'DF' : 'NDF';
  const clips = [
    ...model.video.flatMap((lane, i) => lane.clips.map((c) => clipXml(c, i + 1, 'video', ids, media, model))),
    ...model.audio.flatMap((lane, i) => lane.clips.map((c) => clipXml(c, -(i + 1), 'audio', ids, media, model))),
  ];
  const one = fcpTime(1, r);
  const markers = model.markers.map((m) => (m.chapter
    ? `      <chapter-marker start="${fcpTime(m.frame, r)}" duration="${one}" value="${x(m.name)}" posterOffset="0s"/>`
    : `      <marker start="${fcpTime(m.frame, r)}" duration="${one}" value="${x(m.name)}"/>`));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    '<fcpxml version="1.10">',
    '  <resources>',
    `    <format id="${FORMAT_ID}" frameDuration="${n}/${d}s" width="${model.width}" height="${model.height}" colorSpace="1-1-1 (Rec. 709)"/>`,
    ...model.media.map((m, i) => assetXml(m, i, model)),
    '  </resources>',
    '  <library>',
    '    <event name="Cue">',
    `      <project name="${x(model.name)}">`,
    `        <sequence format="${FORMAT_ID}" duration="${total}" tcStart="0s" tcFormat="${tc}" audioLayout="stereo" audioRate="48k">`,
    '          <spine>',
    `            <gap name="Gap" offset="0s" start="0s" duration="${total}">`,
    ...clips.map((c) => `      ${c.replace(/\n/g, '\n      ')}`),
    ...markers.map((m) => `      ${m}`),
    '            </gap>',
    '          </spine>',
    '        </sequence>',
    '      </project>',
    '    </event>',
    '  </library>',
    '</fcpxml>',
    '',
  ].join('\n');
}
