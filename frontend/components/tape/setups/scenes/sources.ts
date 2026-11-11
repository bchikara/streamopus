import { Camera, Grid2x2, Image as ImageIcon, Images, Mic, Monitor, MonitorUp, Palette, Play, Globe, Type, User, type LucideIcon } from 'lucide-react';
import type { LayerType } from '@/lib/stage/scene';

/**
 * The "Add source" catalogue, Streamlabs/OBS-style (docs/setups/06): every
 * kind of thing a scene can show, grouped the way creators look for it.
 * Only sources that really work are listed; widgets arrive with S1b and S3.
 */

export interface SourceKind { type: LayerType; label: string; description: string; Icon: LucideIcon }
export interface SourceGroup { title: string; items: SourceKind[] }

export const SOURCE_GROUPS: SourceGroup[] = [
  {
    title: 'From your computer',
    items: [
      { type: 'camera', label: 'Webcam', description: 'Any camera connected to this computer: built-in, USB, capture card or virtual camera.', Icon: Camera },
      { type: 'display', label: 'Screen or window', description: 'Your whole screen, one window or a browser tab. Use it for games, slides or apps.', Icon: Monitor },
      { type: 'audio', label: 'Audio input', description: 'An extra microphone or audio interface, mixed into the stream.', Icon: Mic },
    ],
  },
  {
    title: 'People in the call',
    items: [
      { type: 'person', label: 'Person', description: 'The host, a specific guest, or whoever is speaking, in a box you place.', Icon: User },
      { type: 'grid', label: 'Everyone on stage', description: 'An automatic grid of everyone on stage who isn’t placed elsewhere.', Icon: Grid2x2 },
      { type: 'screen', label: 'Shared screen', description: 'A screen shared by anyone on stage from the studio.', Icon: MonitorUp },
    ],
  },
  {
    title: 'Media and graphics',
    items: [
      { type: 'image', label: 'Image', description: 'A logo, overlay or frame. PNG, JPG, GIF, WebP or SVG.', Icon: ImageIcon },
      { type: 'slideshow', label: 'Image slideshow', description: 'Several images that change every few seconds, like sponsor logos.', Icon: Images },
      { type: 'video', label: 'Video', description: 'An intro, a loop or a BRB clip. MP4 or WebM.', Icon: Play },
      { type: 'text', label: 'Text', description: 'Titles, labels and messages in your own words.', Icon: Type },
      { type: 'color', label: 'Colour', description: 'A solid background or a coloured block.', Icon: Palette },
      { type: 'web', label: 'Web page', description: 'Any https page, like a browser source in OBS. Bring alerts or widgets you already use.', Icon: Globe },
    ],
  },
];

export const SOURCE_BY_TYPE: Record<LayerType, SourceKind> = Object.fromEntries(
  SOURCE_GROUPS.flatMap((g) => g.items).map((k) => [k.type, k]),
) as Record<LayerType, SourceKind>;
