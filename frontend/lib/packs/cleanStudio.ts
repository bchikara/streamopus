import type { Scene } from '../stage/scene';
import { alerts, artKit, countdown, layer, line, scene, standardFields } from './build';
import type { PackSlot, ShowPack } from './types';

/**
 * Clean Studio: a quiet editorial look for podcasts and webinars. Big type
 * flush left, generous space, one accent rule. The Live scene is the
 * conversation itself: everyone on stage in a grid over the backdrop, the
 * episode title and handle along the edges.
 */

const k = artKit('cleanStudio');
const SIGN = { x: 5, y: 22, w: 62, h: 38 };

function scenes(): Record<PackSlot, Scene> {
  return {
    startingSoon: scene('Starting soon', '1', [
      k.sky('dusk'),
      k.sign('Starting soon', 'Episode starts in a moment', SIGN, 6.5),
      countdown({ x: 6.5, y: 62, w: 22, h: 12 }, 3.6, '@surface:f2'),
      k.bar('Channel', 'Listen', '@yourchannel', { x: 6.5, y: 79, w: 30, h: 6.5 }),
    ]),
    live: scene('Live', '2', [
      k.sky('dusk'),
      layer('grid', 'Everyone', { x: 4, y: 11, w: 92, h: 71 }, { nameTags: true, layout: 'auto' }),
      k.bar('Live bar', 'Live', '@yourchannel', { x: 4, y: 2.5, w: 26, h: 6 }),
      line('Episode', 'Episode 12: The long game', { x: 4, y: 87, w: 64, h: 6 }, 'left', 2),
      alerts({ x: 72, y: 84, w: 24, h: 11 }),
    ]),
    brb: scene('Be right back', '3', [
      k.sky('night'),
      k.sign('Be right back', 'A short pause', SIGN, 6.5),
    ]),
    ending: scene('Ending', '4', [
      k.sky('dusk'),
      k.sign('Thanks for listening', 'See you next episode', SIGN, 6),
      k.bar('Follow', 'Follow', '@yourchannel', { x: 6.5, y: 68, w: 30, h: 6.5 }),
    ]),
    offline: scene('Offline', '5', [
      k.sky('night'),
      k.sign('Offline', 'New episodes every week', SIGN, 7),
      line('Schedule', 'Next episode: Tuesday, 10 AM', { x: 6.5, y: 64, w: 60, h: 7 }, 'left'),
    ]),
  };
}

export const CLEAN_STUDIO: ShowPack = {
  id: 'clean-studio',
  name: 'Clean Studio',
  version: '0.1.0',
  mood: 'Quiet and editorial: big type, generous space, one accent rule.',
  forWho: 'Podcasts, interviews and webinars',
  category: 'talk',
  legal: 'Original design made for Cue. No third-party names, logos, layouts or fonts beyond Cue’s own font list.',
  brand: {
    name: 'Clean Studio',
    colors: { accent: '#E4572E', primary: '#4A4E55', background: '#F6F4F0', surface: '#FFFFFF', text: '#111214' },
    fonts: { heading: 'Manrope', body: 'Inter' },
    nameTag: 'pill',
    frame: { radius: 14, border: 0, color: '@text' },
    logo: '',
    handles: {},
    graphics: 'clean',
    pack: 'clean-studio',
  },
  palettes: [
    { id: 'paper', name: 'Paper', colors: {} },
    { id: 'ink', name: 'Ink', colors: { accent: '#7DD3FC', primary: '#A1A1AA', background: '#101113', surface: '#1C1D21', text: '#F4F4F2' } },
    { id: 'sage', name: 'Sage', colors: { accent: '#3F7D58', primary: '#56604F', background: '#EEF1EA', surface: '#FBFCF9', text: '#151A14' } },
  ],
  scenes,
  stinger: { art: 'cleanStudio.wipe', ms: 900, cutAt: 450 },
  presets: {
    lowerThirds: [{ title: 'Your guest', subtitle: 'What they do' }, { title: 'Your name', subtitle: 'Host' }, { title: 'Topic', subtitle: 'What we are talking about' }],
    moments: ['Great point', 'Worth a clip', 'Say that again', 'Big idea', 'Ask us'],
    ticker: ['New episodes every week', 'Ask a question in the chat'],
  },
  fields: standardFields(
    { starting: 'Episode starts in a moment', brb: 'A short pause', ending: 'See you next episode', schedule: 'Next episode: Tuesday, 10 AM' },
    [{ key: 'episode', label: 'Episode title', value: 'Episode 12: The long game', max: 60, targets: [{ slot: 'live', layer: 'Episode', prop: 'text' }] }],
  ),
};
