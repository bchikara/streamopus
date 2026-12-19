import { newId, newLayer, type Layer, type LayerType, type Scene } from '../stage/scene';
import type { ArtId } from './art';
import type { PackSlot, ShowPack } from './types';

/**
 * Neon Vice: a retro city at night, a sunset over a lit skyline, glass
 * panels with neon tubes. Cue's own art, mood only: no game names, logos,
 * characters, UI, fonts or music. Every colour is a brand token, so the
 * palettes and the creator's own colours recolour every scene, the frame,
 * the lower third and the stinger. Positions are percent of the 16:9
 * canvas; the Live scene keeps the gameplay centre (x 20.8-72.9, y 14.8-74)
 * clear (docs/THEME_PACKS.md rules).
 */

const L = (type: LayerType, name: string, at: Partial<Layer>, props: Layer['props'] = {}): Layer => {
  const base = newLayer(type);
  return { ...base, name, ...at, props: { ...base.props, ...props } };
};
const FULL = { x: 0, y: 0, w: 100, h: 100 };
const art = (id: ArtId, name: string, at: Partial<Layer>, props: Layer['props'] = {}): Layer => L('widget', name, { ...at, locked: id === 'neonVice.sky' }, { kind: 'art', art: id, color: '@text', accent: '@accent', background: '@background', ...props });
const sky = (variant: 'dusk' | 'night') => art('neonVice.sky', 'City sky', FULL, { variant });
const sign = (title: string, subtitle: string, size = 8): Layer => art('neonVice.sign', 'Sign', { x: 8, y: 16, w: 84, h: 34 }, { title, subtitle, size, motionIn: 'fade', motionOut: 'fade', motionMs: 600, motionDelay: 0 });
const bar = (name: string, title: string, text: string, at: Partial<Layer>): Layer => art('neonVice.bar', name, at, { title, text, size: 1.6, motionIn: 'slideBottom', motionOut: 'slideBottom', motionMs: 500, motionDelay: 300 });
const scene = (name: string, hotkey: string, layers: Layer[]): Scene => ({ id: newId(), name, hotkey, layers });

function scenes(): Record<PackSlot, Scene> {
  return {
    startingSoon: scene('Starting soon', '1', [
      sky('dusk'),
      sign('Starting soon', 'The city wakes up'),
      L('widget', 'Countdown', { x: 38, y: 52, w: 24, h: 13, radius: 12 }, { kind: 'countdown', title: '', text: 'Here we go', color: '@text', accent: '@primary', background: '@background:cc', size: 4 }),
      bar('Channel', 'Live soon', '@yourchannel', { x: 32, y: 84, w: 36, h: 6 }),
    ]),
    live: scene('Live', '2', [
      L('display', 'Game', FULL, { empty: 'people' }),
      L('person', 'Host camera', { x: 74.5, y: 62, w: 23.5, h: 29, radius: 16 }, { bind: 'host', nameTag: false }),
      art('neonVice.frame', 'Camera frame', { x: 74.5, y: 62, w: 23.5, h: 29 }),
      L('grid', 'Guests', { x: 1.5, y: 10, w: 18, h: 40 }, { nameTags: true, layout: 'auto' }),
      bar('Live bar', 'Live', '@yourchannel', { x: 1.5, y: 2.5, w: 22, h: 5.5 }),
      L('alerts', 'Alerts', { x: 75, y: 3, w: 23, h: 14 }, { textColor: '@text', background: '@background:e6', size: 2.2 }),
    ]),
    brb: scene('Be right back', '3', [
      sky('night'),
      sign('Be right back', 'Back in a minute'),
      L('widget', 'Ticker', { x: 0, y: 93, w: 100, h: 7 }, { kind: 'ticker', text: 'Stay close. The night is young.', color: '@text', accent: '@accent', background: '@background:cc', size: 1.8, speed: 30 }),
    ]),
    ending: scene('Ending', '4', [
      sky('dusk'),
      sign('That’s a wrap', 'Thanks for riding along'),
      bar('Follow', 'Follow', '@yourchannel', { x: 32, y: 62, w: 36, h: 6 }),
    ]),
    offline: scene('Offline', '5', [
      sky('night'),
      sign('Offline', 'Lights out for now', 9),
      L('text', 'Schedule', { x: 20, y: 58, w: 60, h: 8 }, { text: 'Next stream: Friday, 8 PM', size: 2.2, color: '@primary', weight: 600, align: 'center', font: '@body', background: '#00000000' }),
    ]),
  };
}

export const NEON_VICE: ShowPack = {
  id: 'neon-vice',
  name: 'Neon Vice',
  version: '0.1.0',
  mood: 'Retro city nights: a sunset over a lit skyline, glass and neon.',
  forWho: 'Gaming and late-night shows',
  category: 'gaming',
  legal: 'Original art made for Cue. Inspired by a mood only: no game names, logos, characters, UI, fonts or music.',
  brand: {
    name: 'Neon Vice',
    colors: { accent: '#FF3EA5', primary: '#2DE2E6', background: '#140A26', surface: '#2A1450', text: '#FFF4FA' },
    fonts: { heading: 'Bebas Neue', body: 'Space Grotesk' },
    nameTag: 'bar',
    frame: { radius: 16, border: 0, color: '@accent' },
    logo: '',
    handles: {},
    graphics: 'neon',
    pack: 'neon-vice',
  },
  palettes: [
    { id: 'dusk', name: 'Dusk', colors: {} },
    { id: 'ultraviolet', name: 'Ultraviolet', colors: { accent: '#9D4DFF', primary: '#3DF5B0', background: '#0B0820', surface: '#1E1448' } },
    { id: 'sunburst', name: 'Sunburst', colors: { accent: '#FF7A2F', primary: '#22D3C5', background: '#1A0B14', surface: '#3A1530' } },
  ],
  scenes,
  stinger: { art: 'neonVice.slash', ms: 1200, cutAt: 600 },
  presets: {
    lowerThirds: [{ title: 'New challenger', subtitle: 'Welcome to the crew' }, { title: 'Mission clear', subtitle: 'Clean and quiet' }, { title: 'Now playing', subtitle: 'Tonight’s run' }],
    moments: ['No way', 'Clutch', 'Jackpot', 'Wipeout', 'Full send'],
    ticker: ['Stay close. The night is young.', 'Follow so you never miss a night'],
  },
  fields: [
    { key: 'channel', label: 'Your handle', value: '@yourchannel', max: 40, targets: [{ slot: 'startingSoon', layer: 'Channel', prop: 'text' }, { slot: 'live', layer: 'Live bar', prop: 'text' }, { slot: 'ending', layer: 'Follow', prop: 'text' }] },
    { key: 'starting', label: 'Starting soon line', value: 'The city wakes up', max: 60, targets: [{ slot: 'startingSoon', layer: 'Sign', prop: 'subtitle' }] },
    { key: 'brb', label: 'Break line', value: 'Back in a minute', max: 60, targets: [{ slot: 'brb', layer: 'Sign', prop: 'subtitle' }] },
    { key: 'ending', label: 'Ending line', value: 'Thanks for riding along', max: 60, targets: [{ slot: 'ending', layer: 'Sign', prop: 'subtitle' }] },
    { key: 'schedule', label: 'Schedule', value: 'Next stream: Friday, 8 PM', max: 60, targets: [{ slot: 'offline', layer: 'Schedule', prop: 'text' }] },
  ],
};
