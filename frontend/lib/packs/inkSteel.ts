import type { Scene } from '../stage/scene';
import { FULL, alerts, artKit, countdown, layer, line, scene, standardFields, ticker } from './build';
import type { PackSlot, ShowPack } from './types';

/**
 * Ink and Steel: comic panels with halftone skies, speed lines and riveted
 * steel plates; every word sits in a caption box. Cue's own art, mood only:
 * no publisher, hero, logo, lettering font or game. The Live scene keeps the
 * gameplay centre (x 20.8-72.9, y 14.8-74) clear.
 */

const k = artKit('inkSteel');
const SIGN = { x: 8, y: 16, w: 84, h: 36 };

function scenes(): Record<PackSlot, Scene> {
  return {
    startingSoon: scene('Starting soon', '1', [
      k.sky('dusk'),
      k.sign('Starting soon', 'Issue one begins', SIGN, 7.5),
      countdown({ x: 38, y: 56, w: 24, h: 12 }, 4, '@background:e6'),
      k.bar('Channel', 'Next', '@yourchannel', { x: 32, y: 75, w: 36, h: 6.5 }),
    ]),
    live: scene('Live', '2', [
      layer('display', 'Game', FULL, { empty: 'people' }),
      layer('person', 'Host camera', { x: 74.5, y: 62, w: 23.5, h: 29, radius: 2 }, { bind: 'host', nameTag: false }),
      k.frame({ x: 74.5, y: 62, w: 23.5, h: 29 }),
      layer('grid', 'Guests', { x: 1.5, y: 10, w: 18, h: 40 }, { nameTags: true, layout: 'auto' }),
      k.bar('Live bar', 'Live', '@yourchannel', { x: 1.5, y: 2.5, w: 24, h: 6 }),
      alerts({ x: 75, y: 3, w: 23, h: 14 }),
    ]),
    brb: scene('Be right back', '3', [
      k.sky('night'),
      k.sign('Be right back', 'Meanwhile, back at base', SIGN, 7.5),
      ticker('To be continued in a moment. Stay on this page.', { x: 0, y: 80, w: 100, h: 7 }, 1.8, '@surface:e6'),
    ]),
    ending: scene('Ending', '4', [
      k.sky('dusk'),
      k.sign('The end', 'Thanks for reading along', SIGN, 8),
      k.bar('Follow', 'Follow', '@yourchannel', { x: 32, y: 62, w: 36, h: 6.5 }),
    ]),
    offline: scene('Offline', '5', [
      k.sky('night'),
      k.sign('Offline', 'Next issue soon', SIGN, 8.5),
      line('Schedule', 'Next stream: Friday, 8 PM', { x: 20, y: 60, w: 60, h: 8 }),
    ]),
  };
}

export const INK_AND_STEEL: ShowPack = {
  id: 'ink-and-steel',
  name: 'Ink and Steel',
  version: '0.1.0',
  mood: 'Comic panels: halftone skies, speed lines, riveted steel and caption boxes.',
  forWho: 'Action, fighting and boss-fight streams',
  category: 'gaming',
  legal: 'Original art made for Cue. Inspired by a mood only: no publisher, hero, game names, logos, characters, UI, lettering fonts or music.',
  brand: {
    name: 'Ink and Steel',
    colors: { accent: '#FFCC00', primary: '#E63946', background: '#16181D', surface: '#3B414B', text: '#F7F3EA' },
    fonts: { heading: 'Oswald', body: 'Montserrat' },
    nameTag: 'box',
    frame: { radius: 2, border: 0, color: '@accent' },
    logo: '',
    handles: {},
    graphics: 'comic',
    pack: 'ink-and-steel',
  },
  palettes: [
    { id: 'classic', name: 'Classic', colors: {} },
    { id: 'cold-steel', name: 'Cold steel', colors: { accent: '#4CC9F0', primary: '#F72585', background: '#0E1424', surface: '#334155' } },
    { id: 'rust', name: 'Rust', colors: { accent: '#F4A261', primary: '#B23A48', background: '#1C1411', surface: '#4A3B33' } },
  ],
  scenes,
  stinger: { art: 'inkSteel.panels', ms: 1100, cutAt: 550 },
  presets: {
    lowerThirds: [{ title: 'New ally', subtitle: 'Joined the crew' }, { title: 'Boss down', subtitle: 'First try' }, { title: 'Now playing', subtitle: 'Chapter one' }],
    moments: ['Bam', 'Critical hit', 'K.O.', 'Comeback', 'Total chaos'],
    ticker: ['To be continued in a moment. Stay on this page.', 'Follow for the next issue'],
  },
  fields: standardFields({ starting: 'Issue one begins', brb: 'Meanwhile, back at base', ending: 'Thanks for reading along', schedule: 'Next stream: Friday, 8 PM' }),
};
