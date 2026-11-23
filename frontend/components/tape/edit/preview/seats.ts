import type { EditSource } from '@/lib/edit/api';
import { mixOf, type EditDoc } from '@/lib/edit/doc';
import type { Seat } from '@/lib/edit/layout';
import { channelId } from '@/lib/edit/player/channel';
import type { TileSeat } from './Tile';

/** Who is on the canvas: every person not hidden, as their camera (or a voice tile when they have no picture), then any screen they shared. `src`: an added source's id, whose files these are. */
export function seatsOf(source: EditSource, doc: EditDoc, src: string | null = null): Array<Seat & TileSeat> {
  const out: Array<Seat & TileSeat> = [];
  for (const p of source.people) {
    if (mixOf(doc, p.id).hidden) continue;
    if (p.video) out.push({ id: channelId(p.id, 'camera', src), personId: p.id, kind: 'camera', name: p.name, visual: channelId(p.id, 'camera', src), watch: channelId(p.id, 'camera', src), screen: false });
    else if (p.audio) out.push({ id: channelId(p.id, 'voice', src), personId: p.id, kind: 'voice', name: p.name, watch: channelId(p.id, 'voice', src), screen: false });
    if (p.screen) out.push({ id: channelId(p.id, 'screen', src), personId: p.id, kind: 'screen', name: p.name, visual: channelId(p.id, 'screen', src), watch: channelId(p.id, 'screen', src), screen: true });
  }
  return out;
}
