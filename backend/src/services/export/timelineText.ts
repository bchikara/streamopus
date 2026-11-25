import { rateLabel, timecode, type TimelineModel } from './timelineModel';

/** The words that go with a timeline export (timelineJob.ts). Pure (checked by __checks__/export-timeline.check.ts). */

export type TimelineFormat = 'fcpxml' | 'xml';
/** How long the media links in the list work (the longest a signed storage link may last). */
export const LINK_DAYS = 7;

const HOW: Record<TimelineFormat, string> = {
  fcpxml: 'Final Cut Pro: File > Import > XML. DaVinci Resolve: File > Import > Timeline. Put the media files in the same folder as this timeline first; anything shown offline can be relinked by name.',
  xml: 'Premiere Pro: File > Import, choose this .xml file. When Premiere asks for the media ("Link Media"), point it at the folder with the files below; it finds them by name.',
};

/** The media list: what each file is, its 7-day link, and how to open the timeline. */
export function mediaListText(model: TimelineModel, format: TimelineFormat, links: Map<string, string>, made: Date): string {
  const until = new Date(made.getTime() + LINK_DAYS * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const lanes = [...model.video, ...model.audio];
  return [
    `${model.name}: timeline for ${format === 'fcpxml' ? 'Final Cut Pro and DaVinci Resolve (FCPXML 1.10)' : 'Premiere Pro (FCP7 XML)'}`,
    `${rateLabel(model.rate)} fps, ${model.width} x ${model.height}, ${timecode(model.totalFrames, model.rate)} long, ${lanes.length} tracks, ${model.markers.length} markers.`,
    '',
    HOW[format],
    '',
    `Media (links work until ${until}; export the timeline again in Cue for fresh ones):`,
    ...model.media.flatMap((m) => [`- ${m.file}`, `  ${links.get(m.id) ?? 'no link: the file is missing'}`]),
    '',
  ].join('\n');
}
