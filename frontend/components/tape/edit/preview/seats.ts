import type { EditSource } from '@/lib/edit/api';
import { mixOf, type EditDoc } from '@/lib/edit/doc';
import type { Seat } from '@/lib/edit/layout';
import { angleChannelId, channelId } from '@/lib/edit/player/channel';
import type { Shot } from '@/lib/edit/angles';
import type { TileSeat } from './Tile';

/** The channel of the camera a person is on in `shot` (multicam, lib/edit/angles.ts): their main camera unless a switch chose another. */
function cameraChannel(p: EditSource['people'][number], shot: Shot | undefined, src: string | null): string {
  const cam = shot?.cams.get(p.id);
  const i = cam ? (p.angles ?? []).findIndex((a) => a.trackId === cam) : -1;
  return i >= 0 ? angleChannelId(p.id, i + 1, src) : channelId(p.id, 'camera', src);
}

/**
 * Who is on the canvas: every person not hidden, as their camera (or a voice tile when they have no picture), then any screen they shared.
 * `src`: an added source's id, whose files these are. `shot`: the multicam shot of the moment, for which camera each person is on.
 */
export function seatsOf(source: EditSource, doc: EditDoc, src: string | null = null, shot?: Shot): Array<Seat & TileSeat> {
  const out: Array<Seat & TileSeat> = [];
  for (const p of source.people) {
    if (mixOf(doc, p.id).hidden) continue;
    if (p.video) { const cam = cameraChannel(p, shot, src); out.push({ id: channelId(p.id, 'camera', src), personId: p.id, kind: 'camera', name: p.name, visual: cam, watch: cam, screen: false }); }
    else if (p.audio) out.push({ id: channelId(p.id, 'voice', src), personId: p.id, kind: 'voice', name: p.name, watch: channelId(p.id, 'voice', src), screen: false });
    if (p.screen) out.push({ id: channelId(p.id, 'screen', src), personId: p.id, kind: 'screen', name: p.name, visual: channelId(p.id, 'screen', src), watch: channelId(p.id, 'screen', src), screen: true });
  }
  return out;
}
