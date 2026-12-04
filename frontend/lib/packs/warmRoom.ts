import type { Scene } from '../stage/scene';
import { alerts, artKit, countdown, layer, line, scene, standardFields } from './build';
import type { PackSlot, ShowPack } from './types';

/**
 * Warm Room: a cosy set for talk shows. Wood panelling, a lamp's pool of
 * light, a shelf with books and a plant; cards look like stitched leather.
 * Words sit on the left so the shelf on the right stays in view. The Live
 * scene puts everyone on stage over the room.
 */

const k = artKit('warmRoom');
const SIGN = { x: 4, y: 26, w: 58, h: 34 };

function scenes(): Record<PackSlot, Scene> {
  return {
    startingSoon: scene('Starting soon', '1', [
      k.sky('dusk'),
      k.sign('Starting soon', 'Pull up a chair', SIGN, 6.5),
      countdown({ x: 21, y: 61, w: 24, h: 12 }, 3.8, '@surface:e6'),
      k.bar('Channel', 'Tonight', '@yourchannel', { x: 13, y: 79, w: 40, h: 7 }),
    ]),
    live: scene('Live', '2', [
      k.sky('dusk'),
      layer('grid', 'Everyone', { x: 4, y: 11, w: 92, h: 72 }, { nameTags: true, layout: 'auto' }),
      k.bar('Live bar', 'Live', '@yourchannel', { x: 4, y: 2.5, w: 28, h: 6.5 }),
      alerts({ x: 72, y: 84, w: 24, h: 11 }),
    ]),
    brb: scene('Be right back', '3', [
      k.sky('night'),
      k.sign('Be right back', 'Topping up the tea', SIGN, 6.5),
    ]),
    ending: scene('Ending', '4', [
      k.sky('dusk'),
      k.sign('Goodnight', 'Thanks for staying up with us', SIGN, 7),
      k.bar('Follow', 'Follow', '@yourchannel', { x: 13, y: 66, w: 40, h: 7 }),
    ]),
    offline: scene('Offline', '5', [
      k.sky('night'),
      k.sign('Offline', 'The lamp is off for now', SIGN, 7),
      line('Schedule', 'Next show: Thursday, 9 PM', { x: 4, y: 62, w: 58, h: 8 }),
    ]),
  };
}

export const WARM_ROOM: ShowPack = {
  id: 'warm-room',
  name: 'Warm Room',
  version: '0.1.0',
  mood: 'Cosy and lamp-lit: wood panels, a shelf of books, soft lights.',
  forWho: 'Talk shows, chats and cosy streams',
  category: 'talk',
  legal: 'Original art made for Cue. No third-party names, logos, sets, characters or fonts beyond Cue’s own font list.',
  brand: {
    name: 'Warm Room',
    colors: { accent: '#FFB347', primary: '#E3B98A', background: '#2B1C13', surface: '#4A3022', text: '#FFF4E3' },
    fonts: { heading: 'Playfair Display', body: 'Manrope' },
    nameTag: 'pill',
    frame: { radius: 18, border: 0, color: '@accent' },
    logo: '',
    handles: {},
    graphics: 'warm',
    pack: 'warm-room',
  },
  palettes: [
    { id: 'lamplight', name: 'Lamplight', colors: {} },
    { id: 'evergreen', name: 'Evergreen', colors: { accent: '#F2C14E', primary: '#A9CBA4', background: '#14231C', surface: '#22392D' } },
    { id: 'rosewood', name: 'Rosewood', colors: { accent: '#FF9E7A', primary: '#E8B4B8', background: '#2B1418', surface: '#48242B' } },
  ],
  scenes,
  stinger: { art: 'warmRoom.iris', ms: 1000, cutAt: 500 },
  presets: {
    lowerThirds: [{ title: 'Tonight’s guest', subtitle: 'What they do' }, { title: 'Your name', subtitle: 'Your host' }, { title: 'On the couch', subtitle: 'Tonight’s topic' }],
    moments: ['Ha!', 'Story time', 'No way', 'Hot take', 'Love this'],
    ticker: ['Pull up a chair, we start soon', 'Send a question for the couch'],
  },
  fields: standardFields({ starting: 'Pull up a chair', brb: 'Topping up the tea', ending: 'Thanks for staying up with us', schedule: 'Next show: Thursday, 9 PM' }),
};
