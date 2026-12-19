import type { Scene } from '../stage/scene';
import { alerts, artKit, countdown, layer, line, scene, standardFields, ticker } from './build';
import type { PackSlot, ShowPack } from './types';

/**
 * Signal: a tech and news broadcast set. A deep-blue room with a turning
 * wire globe, titles on solid slabs, two-tier news straps and a ticker
 * along the bottom. The Live scene is a presentation: the shared screen
 * large on the left, the host and guests in a column on the right, the
 * ticker underneath. No real network names or marks.
 */

const k = artKit('signal');
const SIGN = { x: 4, y: 24, w: 58, h: 36 };
const TICKER = { x: 0, y: 92.5, w: 100, h: 7.5 };
const NEWS = 'Welcome to the show. Questions in the chat are read live. Follow for the next broadcast.';

function scenes(): Record<PackSlot, Scene> {
  return {
    startingSoon: scene('Starting soon', '1', [
      k.sky('dusk'),
      k.sign('Starting soon', 'Live in a moment', SIGN, 6.5),
      countdown({ x: 5.5, y: 62, w: 22, h: 12 }, 3.8, '@surface:e6'),
      k.bar('Channel', 'Next', '@yourchannel', { x: 5.5, y: 78, w: 34, h: 6.5 }),
      ticker(NEWS, TICKER, 1.8, '@surface:e6'),
    ]),
    live: scene('Live', '2', [
      k.sky('night'),
      layer('display', 'Screen', { x: 2.5, y: 10.5, w: 70.5, h: 79.5 }, { empty: 'people' }),
      k.frame({ x: 2.5, y: 10.5, w: 70.5, h: 79.5 }, 'Screen frame'),
      layer('person', 'Host camera', { x: 75, y: 10.5, w: 22.5, h: 31, radius: 2 }, { bind: 'host', nameTag: true }),
      k.frame({ x: 75, y: 10.5, w: 22.5, h: 31 }),
      layer('grid', 'Guests', { x: 75, y: 45, w: 22.5, h: 45 }, { nameTags: true, layout: 'auto' }),
      k.bar('Live bar', 'Live', '@yourchannel', { x: 2.5, y: 2.5, w: 28, h: 6 }),
      alerts({ x: 66, y: 1.5, w: 31.5, h: 7.5 }),
      ticker(NEWS, TICKER, 1.8, '@surface:e6'),
    ]),
    brb: scene('Be right back', '3', [
      k.sky('night'),
      k.sign('Be right back', 'Stay with us', SIGN, 6.5),
      ticker(NEWS, TICKER, 1.8, '@surface:e6'),
    ]),
    ending: scene('Ending', '4', [
      k.sky('dusk'),
      k.sign('That’s the show', 'Thanks for tuning in', SIGN, 6.5),
      k.bar('Follow', 'Follow', '@yourchannel', { x: 5.5, y: 66, w: 34, h: 6.5 }),
    ]),
    offline: scene('Offline', '5', [
      k.sky('night'),
      k.sign('Off air', 'Back on schedule soon', SIGN, 7),
      line('Schedule', 'Next broadcast: Monday, 6 PM', { x: 5.5, y: 64, w: 56, h: 7 }, 'left'),
    ]),
  };
}

export const SIGNAL: ShowPack = {
  id: 'signal',
  name: 'Signal',
  version: '0.1.0',
  mood: 'A broadcast desk: deep blue, a turning wire globe, news straps and a ticker.',
  forWho: 'Tech talks, news, webinars and launches',
  category: 'talk',
  legal: 'Original design made for Cue. No real network, channel or brand names, logos, layouts or fonts beyond Cue’s own font list.',
  brand: {
    name: 'Signal',
    colors: { accent: '#E63946', primary: '#4CC9F0', background: '#0A0F1C', surface: '#15223D', text: '#FFFFFF' },
    fonts: { heading: 'Oswald', body: 'Inter' },
    nameTag: 'bar',
    frame: { radius: 2, border: 0, color: '@primary' },
    logo: '',
    handles: {},
    graphics: 'signal',
    pack: 'signal',
  },
  palettes: [
    { id: 'night-desk', name: 'Night desk', colors: {} },
    { id: 'daybreak', name: 'Daybreak', colors: { accent: '#D62828', primary: '#1D4ED8', background: '#E9EEF5', surface: '#FFFFFF', text: '#0B1320' } },
    { id: 'mono', name: 'Mono', colors: { accent: '#FFD60A', primary: '#C9CDD2', background: '#101010', surface: '#242424' } },
  ],
  scenes,
  stinger: { art: 'signal.sweep', ms: 1000, cutAt: 500 },
  presets: {
    lowerThirds: [{ title: 'Your guest', subtitle: 'Role, company' }, { title: 'Your name', subtitle: 'Host' }, { title: 'Up next', subtitle: 'The next topic' }],
    moments: ['Breaking', 'Just in', 'Big news', 'Demo time', 'Q and A'],
    ticker: [NEWS, 'Ask your question in the chat'],
  },
  fields: standardFields(
    { starting: 'Live in a moment', brb: 'Stay with us', ending: 'Thanks for tuning in', schedule: 'Next broadcast: Monday, 6 PM' },
    [{ key: 'ticker', label: 'Ticker', value: NEWS, max: 200, targets: [{ slot: 'startingSoon', layer: 'Ticker', prop: 'text' }, { slot: 'live', layer: 'Ticker', prop: 'text' }, { slot: 'brb', layer: 'Ticker', prop: 'text' }] }],
  ),
};
