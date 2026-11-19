import type { EditSource } from '@/lib/edit/api';
import { mixOf, type EditDoc } from '@/lib/edit/doc';
import type { Seat } from '@/lib/edit/layout';
import { channelId } from '@/lib/edit/player/channel';
import type { TileSeat } from './Tile';

/** Who is on the canvas: every person not hidden, as their camera (or a voice tile when they have no picture), then any screen they shared. */
export function seatsOf(source: EditSource, doc: EditDoc): Array<Seat & TileSeat> {
  const out: Array<Seat & TileSeat> = [];
  for (const p of source.people) {
    if (mixOf(doc, p.id).hidden) continue;
    if (p.video) out.push({ id: channelId(p.id, 'camera'), personId: p.id, kind: 'camera', name: p.name, visual: channelId(p.id, 'camera'), watch: channelId(p.id, 'camera'), screen: false });
    else if (p.audio) out.push({ id: channelId(p.id, 'voice'), personId: p.id, kind: 'voice', name: p.name, watch: channelId(p.id, 'voice'), screen: false });
    if (p.screen) out.push({ id: channelId(p.id, 'screen'), personId: p.id, kind: 'screen', name: p.name, visual: channelId(p.id, 'screen'), watch: channelId(p.id, 'screen'), screen: true });
  }
  return out;
}
