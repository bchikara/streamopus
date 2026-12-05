import type { Scene } from '../stage/scene';
import { FULL, alerts, artKit, countdown, layer, line, scene, standardFields, ticker } from './build';
import type { PackSlot, ShowPack } from './types';

/**
 * Samurai Dawn: ink wash on paper, a rising sun, wind in tall grass and
 * drifting petals. Cue's own art, mood only: no game names, characters,
 * crests, script, fonts or music. Paper is the brand background and ink the
 * brand text, so the Moonlit palette turns it to light ink on indigo. The
 * Live scene keeps the gameplay centre (x 20.8-72.9, y 14.8-74) clear.
 */

const k = artKit('samuraiDawn');
const SIGN = { x: 10, y: 6, w: 80, h: 34 };

function scenes(): Record<PackSlot, Scene> {
  return {
    startingSoon: scene('Starting soon', '1', [
      k.sky('dusk'),
      k.sign('Starting soon', 'The wind is rising', SIGN, 7.5),
      countdown({ x: 38, y: 57, w: 24, h: 12 }, 4, '@background:e6'),
      k.bar('Channel', 'Soon', '@yourchannel', { x: 33, y: 82, w: 34, h: 6.5 }),
    ]),
    live: scene('Live', '2', [
      layer('display', 'Game', FULL, { empty: 'people' }),
      layer('person', 'Host camera', { x: 74.5, y: 62, w: 23.5, h: 29, radius: 4 }, { bind: 'host', nameTag: false }),
      k.frame({ x: 74.5, y: 62, w: 23.5, h: 29 }),
      layer('grid', 'Guests', { x: 1.5, y: 10, w: 18, h: 40 }, { nameTags: true, layout: 'auto' }),
      k.bar('Live bar', 'Live', '@yourchannel', { x: 1.5, y: 2.5, w: 24, h: 6 }),
      alerts({ x: 75, y: 3, w: 23, h: 14 }),
    ]),
    brb: scene('Be right back', '3', [
      k.sky('night'),
      k.sign('Be right back', 'A short rest by the fire', SIGN, 7.5),
      ticker('Sharpen up. The road continues soon.', { x: 0, y: 93, w: 100, h: 7 }, 1.8, '@background:e6'),
    ]),
    ending: scene('Ending', '4', [
      k.sky('dusk'),
      k.sign('Until next dawn', 'Thank you for walking with us', SIGN, 7.5),
      k.bar('Follow', 'Follow', '@yourchannel', { x: 33, y: 62, w: 34, h: 6.5 }),
    ]),
    offline: scene('Offline', '5', [
      k.sky('night'),
      k.sign('Offline', 'The camp is quiet', SIGN, 8.5),
      line('Schedule', 'Next stream: Friday, 8 PM', { x: 20, y: 58, w: 60, h: 8 }),
    ]),
  };
}

export const SAMURAI_DAWN: ShowPack = {
  id: 'samurai-dawn',
  name: 'Samurai Dawn',
  version: '0.1.0',
  mood: 'Ink wash on paper: a rising sun, tall grass in the wind, falling petals.',
  forWho: 'Story games, action and calm late streams',
  category: 'gaming',
  legal: 'Original art made for Cue. Inspired by a mood only: no game names, logos, characters, crests, script, UI, fonts or music.',
  brand: {
    name: 'Samurai Dawn',
    colors: { accent: '#C8102E', primary: '#5B4636', background: '#F3EAD7', surface: '#E4D5B7', text: '#17130F' },
    fonts: { heading: 'Playfair Display', body: 'Manrope' },
    nameTag: 'minimal',
    frame: { radius: 4, border: 0, color: '@text' },
    logo: '',
    handles: {},
    graphics: 'ink',
    pack: 'samurai-dawn',
  },
  palettes: [
    { id: 'dawn', name: 'Dawn', colors: {} },
    { id: 'moonlit', name: 'Moonlit', colors: { accent: '#D8C38E', primary: '#9FB0CC', background: '#121827', surface: '#222B40', text: '#EFE8D8' } },
    { id: 'autumn', name: 'Autumn', colors: { accent: '#D2561E', primary: '#6B3E26', background: '#F4E3C8', surface: '#E8CFA6', text: '#2A1A10' } },
  ],
  scenes,
  stinger: { art: 'samuraiDawn.brush', ms: 1200, cutAt: 600 },
  presets: {
    lowerThirds: [{ title: 'A new arrival', subtitle: 'Welcome to the road' }, { title: 'Duel won', subtitle: 'Clean and patient' }, { title: 'Now playing', subtitle: 'Tonight’s chapter' }],
    moments: ['One strike', 'Flawless', 'Honour', 'So close', 'Perfect parry'],
    ticker: ['Sharpen up. The road continues soon.', 'Follow so you never miss a dawn'],
  },
  fields: standardFields({ starting: 'The wind is rising', brb: 'A short rest by the fire', ending: 'Thank you for walking with us', schedule: 'Next stream: Friday, 8 PM' }),
};
