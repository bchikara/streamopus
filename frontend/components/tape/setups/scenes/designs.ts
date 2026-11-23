import { newLayer, type Layer, type LayerType } from '@/lib/stage/scene';

/**
 * Ready-made designs for the Add source dialog: a few plain layers placed
 * together (Canva's and StreamYard's "brand overlays", Streamlabs' theme
 * pieces), added to the scene being edited rather than as a whole new scene.
 * Colours, fonts and the logo are brand tokens (lib/stage/brand.ts), so a
 * design is drawn in the setup's brand and follows it when the brand changes.
 * Every piece stays an ordinary, editable layer.
 */

const L = (type: LayerType, at: Partial<Layer> & { props?: Layer['props'] }): Layer => {
  const base = newLayer(type);
  return { ...base, ...at, props: { ...base.props, ...(at.props ?? {}) } };
};
const text = (name: string, value: string, at: Partial<Layer>, look: Layer['props']): Layer =>
  L('text', { name, ...at, props: { text: value, size: 3, color: '@text', weight: 600, align: 'left', background: '#00000000', ...look } });

export interface Design { id: string; label: string; hint: string; description: string; layers: () => Layer[] }

export const DESIGNS: Design[] = [
  {
    id: 'name-bar', label: 'Name bar', hint: 'Name and title, brand colours', description: 'A bar in your accent colour with a name and a second line, bottom left.',
    layers: () => [
      L('color', { name: 'Name bar', x: 4, y: 76, w: 38, h: 15, radius: 12, props: { color: '@accent', stroke: '#000000', strokeWidth: 0 } }),
      text('Name', 'Your name', { x: 6, y: 77.5, w: 34, h: 7 }, { size: 2.6, color: '@background', weight: 800, font: '@heading' }),
      text('Second line', 'What you do or where to find you', { x: 6, y: 84, w: 34, h: 5.5 }, { size: 1.6, color: '@background', weight: 500 }),
    ],
  },
  {
    id: 'title-card', label: 'Title card', hint: 'Full-screen title', description: 'Your brand background with a big title and a line under it. Good for intros and breaks.',
    layers: () => [
      L('color', { name: 'Background', x: 0, y: 0, w: 100, h: 100, props: { color: '@background', stroke: '#000000', strokeWidth: 0 } }),
      text('Title', 'Episode title', { x: 8, y: 36, w: 84, h: 18 }, { size: 6, weight: 800, align: 'center', font: '@heading' }),
      text('Subtitle', 'With a special guest', { x: 8, y: 56, w: 84, h: 8 }, { size: 2.4, color: '@accent', align: 'center' }),
    ],
  },
  {
    id: 'brb', label: 'Be right back', hint: 'Break screen', description: 'A full-screen break card with a message and your logo.',
    layers: () => [
      L('color', { name: 'Background', x: 0, y: 0, w: 100, h: 100, props: { color: '@surface', stroke: '#000000', strokeWidth: 0 } }),
      text('Message', 'Be right back', { x: 8, y: 38, w: 84, h: 16 }, { size: 6, weight: 800, align: 'center', font: '@heading' }),
      L('image', { name: 'Logo', x: 45, y: 60, w: 10, h: 12, props: { src: '@logo', fit: 'contain' } }),
    ],
  },
  {
    id: 'camera-frame', label: 'Camera frame', hint: 'Outline for a webcam', description: 'A rounded outline in your accent colour, bottom right, to put around a webcam.',
    layers: () => [L('color', { name: 'Camera frame', x: 65, y: 59, w: 32, h: 36, filters: [{ id: 'frame-mask', type: 'mask', on: true, shape: 'rounded' }], props: { color: '#00000000', stroke: '@accent', strokeWidth: 8 } })],
  },
  {
    id: 'socials', label: 'Socials bar', hint: 'Handle and website', description: 'A slim bar along the bottom with your handle and website.',
    layers: () => [
      L('color', { name: 'Socials bar', x: 0, y: 93, w: 100, h: 7, props: { color: '@surface', stroke: '#000000', strokeWidth: 0 } }),
      text('Socials', '@yourhandle   ·   yoursite.com', { x: 2, y: 93, w: 96, h: 7 }, { size: 1.8, align: 'center' }),
    ],
  },
  {
    id: 'logo-corner', label: 'Logo corner', hint: 'Your logo, top right', description: 'Your brand logo in the top right corner. Add a logo in the Brand tab.',
    layers: () => [L('image', { name: 'Logo', x: 88, y: 3, w: 9, h: 9, props: { src: '@logo', fit: 'contain' } })],
  },
];
