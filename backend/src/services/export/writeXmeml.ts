import { canDrop, escapeXml as x, mediaFrames, srcRange, timecode, type TimelineClip, type TimelineLane, type TimelineMedia, type TimelineModel } from './timelineModel';

/**
 * Final Cut Pro 7 XML (xmeml version 4), the timeline exchange file Adobe Premiere Pro imports
 * (File > Import) and DaVinci Resolve reads too. Pure (checked by __checks__/export-timeline.check.ts).
 *
 * One video track per person's camera, other angle and screen, one audio track per person's sound;
 * clip items carry timeline `start`/`end` and file `in`/`out` in frames of the sequence rate. Speed,
 * reverse and freeze frames are the Time Remap filter (speed in percent, a freeze as one file frame
 * held for the clip's length); a person's volume is the Audio Levels filter; chapters and the edit's
 * markers are sequence markers. Each file is described in full on first use and referred to by id
 * after. Files are named, not located: Premiere asks for the folder on import ("Link Media") and
 * finds every file by name.
 */

const rateXml = (model: TimelineModel, pad: string) => `${pad}<rate>\n${pad}  <timebase>${model.rate.timebase}</timebase>\n${pad}  <ntsc>${model.rate.ntsc ? 'TRUE' : 'FALSE'}</ntsc>\n${pad}</rate>`;

function fileXml(m: TimelineMedia, id: string, model: TimelineModel, seen: Set<string>, pad: string): string {
  if (seen.has(id)) return `${pad}<file id="${id}"/>`;
  seen.add(id);
  const video = m.hasVideo ? `${pad}    <video>\n${pad}      <samplecharacteristics>\n${pad}        <width>${m.width ?? model.width}</width>\n${pad}        <height>${m.height ?? model.height}</height>\n${pad}      </samplecharacteristics>\n${pad}    </video>\n` : '';
  const audio = m.hasAudio ? `${pad}    <audio>\n${pad}      <samplecharacteristics>\n${pad}        <depth>16</depth>\n${pad}        <samplerate>48000</samplerate>\n${pad}      </samplecharacteristics>\n${pad}      <channelcount>2</channelcount>\n${pad}    </audio>\n` : '';
  return [
    `${pad}<file id="${id}">`,
    `${pad}  <name>${x(m.file)}</name>`,
    `${pad}  <pathurl>file://localhost/${x(encodeURIComponent(m.file))}</pathurl>`,
    rateXml(model, `${pad}  `),
    `${pad}  <duration>${mediaFrames(m, model)}</duration>`,
    `${pad}  <media>\n${video}${audio}${pad}  </media>`,
    `${pad}</file>`,
  ].join('\n');
}

function param(id: string, value: string, pad: string, range?: [number, number]): string {
  return `${pad}<parameter>\n${pad}  <parameterid>${id}</parameterid>\n${pad}  <name>${id}</name>\n${range ? `${pad}  <valuemin>${range[0]}</valuemin>\n${pad}  <valuemax>${range[1]}</valuemax>\n` : ''}${pad}  <value>${value}</value>\n${pad}</parameter>`;
}

/** Percent of normal speed this clip plays at: file frames read over timeline frames (a freeze reads one). */
export function speedPercent(c: Pick<TimelineClip, 'srcIn' | 'frames' | 'rate'>): number {
  const r = srcRange(c);
  return Math.round((10000 * (r.hi - r.lo)) / Math.max(1, c.frames)) / 100;
}

function filtersXml(c: TimelineClip, kind: 'video' | 'audio', pad: string): string[] {
  const out: string[] = [];
  const p = `${pad}    `;
  if (c.rate !== 1) {
    out.push([
      `${pad}<filter>`, `${pad}  <effect>`, `${pad}    <name>Time Remap</name>`, `${pad}    <effectid>timeremap</effectid>`,
      `${pad}    <effectcategory>motion</effectcategory>`, `${pad}    <effecttype>motion</effecttype>`, `${pad}    <mediatype>${kind}</mediatype>`,
      param('variablespeed', '0', p, [0, 1]), param('speed', String(speedPercent(c)), p, [-100000, 100000]),
      param('reverse', c.rate < 0 ? 'TRUE' : 'FALSE', p), param('frameblending', 'FALSE', p),
      `${pad}  </effect>`, `${pad}</filter>`,
    ].join('\n'));
  }
  if (kind === 'audio' && c.gain !== 1) {
    out.push([
      `${pad}<filter>`, `${pad}  <effect>`, `${pad}    <name>Audio Levels</name>`, `${pad}    <effectid>audiolevels</effectid>`,
      `${pad}    <effectcategory>audiolevels</effectcategory>`, `${pad}    <effecttype>audiolevels</effecttype>`, `${pad}    <mediatype>audio</mediatype>`,
      param('level', String(Number(c.gain.toFixed(5))), p, [0, 3.98109]), `${pad}  </effect>`, `${pad}</filter>`,
    ].join('\n'));
  }
  return out;
}

interface ClipCtx { model: TimelineModel; media: Map<string, TimelineMedia>; fileIds: Map<string, string>; seen: Set<string>; next: () => number }

function clipXml(c: TimelineClip, kind: 'video' | 'audio', ctx: ClipCtx): string {
  const pad = '            ';
  const m = ctx.media.get(c.media) as TimelineMedia;
  const r = srcRange(c);
  const audioOnly = kind === 'audio';
  return [
    `${pad}<clipitem id="clipitem-${ctx.next()}">`,
    `${pad}  <name>${x(c.name)}</name>`,
    `${pad}  <enabled>${c.enabled ? 'TRUE' : 'FALSE'}</enabled>`,
    `${pad}  <duration>${mediaFrames(m, ctx.model)}</duration>`,
    rateXml(ctx.model, `${pad}  `),
    `${pad}  <start>${c.start}</start>`,
    `${pad}  <end>${c.start + c.frames}</end>`,
    `${pad}  <in>${r.lo}</in>`,
    `${pad}  <out>${r.hi}</out>`,
    fileXml(m, ctx.fileIds.get(c.media) as string, ctx.model, ctx.seen, `${pad}  `),
    `${pad}  <sourcetrack>\n${pad}    <mediatype>${kind}</mediatype>${audioOnly ? `\n${pad}    <trackindex>1</trackindex>` : ''}\n${pad}  </sourcetrack>`,
    ...filtersXml(c, kind, `${pad}  `),
    `${pad}</clipitem>`,
  ].join('\n');
}

function trackXml(lane: TimelineLane, ctx: ClipCtx): string {
  return [`        <track>`, ...lane.clips.map((c) => clipXml(c, lane.kind, ctx)), `        </track>`].join('\n');
}

function markerXml(m: TimelineModel['markers'][number]): string {
  return `    <marker>\n      <name>${x(m.name)}</name>\n      <comment>${m.chapter ? 'Chapter' : ''}</comment>\n      <in>${m.frame}</in>\n      <out>-1</out>\n    </marker>`;
}

export function xmemlOf(model: TimelineModel): string {
  let n = 0;
  const ctx: ClipCtx = {
    model, media: new Map(model.media.map((m) => [m.id, m])), fileIds: new Map(model.media.map((m, i) => [m.id, `file-${i + 1}`])), seen: new Set(), next: () => ++n,
  };
  const df = canDrop(model.rate);
  const sample = `            <samplecharacteristics>\n              <depth>16</depth>\n              <samplerate>48000</samplerate>\n            </samplecharacteristics>`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE xmeml>',
    '<xmeml version="4">',
    '  <sequence id="sequence-1">',
    `    <name>${x(model.name)}</name>`,
    `    <duration>${model.totalFrames}</duration>`,
    rateXml(model, '    '),
    `    <timecode>\n${rateXml(model, '      ')}\n      <string>${timecode(0, model.rate, df)}</string>\n      <frame>0</frame>\n      <displayformat>${df ? 'DF' : 'NDF'}</displayformat>\n    </timecode>`,
    ...model.markers.map(markerXml),
    '    <media>',
    '      <video>',
    `        <format>\n          <samplecharacteristics>\n${rateXml(model, '            ')}\n            <width>${model.width}</width>\n            <height>${model.height}</height>\n            <pixelaspectratio>square</pixelaspectratio>\n          </samplecharacteristics>\n        </format>`,
    ...model.video.map((l) => trackXml(l, ctx)),
    '      </video>',
    '      <audio>',
    '        <numOutputChannels>2</numOutputChannels>',
    `        <format>\n${sample.replace(/^ {4}/gm, '')}\n        </format>`,
    ...model.audio.map((l) => trackXml(l, ctx)),
    '      </audio>',
    '    </media>',
    '  </sequence>',
    '</xmeml>',
    '',
  ].join('\n');
}
