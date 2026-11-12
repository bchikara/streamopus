import { newId, newLayer, type Layer, type LayerType, type Scene } from '@/lib/stage/scene';

/**
 * Starter scene sets for every kind of show, not just gaming (research:
 * docs/setups/02 and 05; Streamlabs themes come per show type). Each one is
 * plain layers, so everything stays editable after it is added. Colours,
 * fonts and the logo are brand tokens (lib/stage/brand.ts), so a template
 * installs in the setup's own brand and follows it when the brand changes.
 */

/** `mine`: a template the user saved (a scene preset or a whole setup), with the brand a setup template used. */
export interface SceneTemplate { id: string; name: string; forWho: string; hero: number; scenes: () => Scene[]; mine?: { kind: 'scene' | 'setup'; brandId: string | null } }

/**
 * Copies of saved scenes with fresh scene and layer ids, so a template can be
 * added any number of times. Scene sources and per-canvas placements follow
 * the new ids.
 */
export function cloneScenes(scenes: Scene[]): Scene[] {
  const sceneIds = new Map(scenes.map((s) => [s.id, newId()]));
  return scenes.map((s) => {
    const layerIds = new Map(s.layers.map((l) => [l.id, newId()]));
    const remap = <T,>(o?: Record<string, T>) => (o ? Object.fromEntries(Object.entries(o).filter(([k]) => layerIds.has(k)).map(([k, v]) => [layerIds.get(k)!, v])) : undefined);
    return {
      ...s, id: sceneIds.get(s.id)!, hotkey: '', nested: undefined,
      layers: s.layers.map((l) => ({
        ...l, id: layerIds.get(l.id)!, crop: { ...l.crop }, filters: l.filters?.map((f) => ({ ...f })),
        props: l.type === 'scene' && sceneIds.has(String(l.props.sceneId)) ? { ...l.props, sceneId: sceneIds.get(String(l.props.sceneId))! } : { ...l.props },
      })),
      vertical: remap(s.vertical), square: remap(s.square),
    };
  });
}

const L = (type: LayerType, at: Partial<Layer> & { props?: Layer['props'] } = {}): Layer => {
  const base = newLayer(type);
  return { ...base, ...at, props: { ...base.props, ...(at.props ?? {}) } };
};
const bg = (color: string) => L('color', { name: 'Background', props: { color } });
const title = (text: string, at: Partial<Layer> = {}, size = 6) => L('text', { name: text, x: 8, y: 38, w: 84, h: 22, ...at, props: { text, size, color: '@text', weight: 700, align: 'center', background: '#00000000', font: '@heading' } });
const lowerThird = (text: string) => L('text', { name: 'Lower third', x: 4, y: 82, w: 46, h: 10, radius: 10, props: { text, size: 2.4, color: '@background', weight: 600, align: 'left', background: '@accent:ee' } });
/** The brand's logo in a corner; empty until the brand has one. */
const logo = (at: Partial<Layer> = {}) => L('image', { name: 'Logo', x: 88, y: 3, w: 9, h: 9, ...at, props: { src: '@logo', fit: 'contain' } });
const scene = (name: string, layers: Layer[]): Scene => ({ id: newId(), name, layers });

export const SCENE_TEMPLATES: SceneTemplate[] = [
  {
    id: 'podcast', name: 'Video podcast', forWho: 'Two to four people talking, recorded and streamed', hero: 1,
    scenes: () => [
      scene('Intro', [bg('@background'), title('Episode title'), L('text', { name: 'Show name', x: 8, y: 60, w: 84, h: 8, props: { text: 'Your show', size: 2.4, color: '@accent', weight: 600, align: 'center' } })]),
      scene('Conversation', [bg('@background'), L('grid', { x: 3, y: 5, w: 94, h: 84 }), L('text', { name: 'Show name', x: 3, y: 91, w: 50, h: 6, props: { text: 'Your show', size: 1.8, color: '#9AA0A8', weight: 600 } }), logo({ y: 90, h: 8 })]),
      scene('Ending', [bg('@background'), title('Thanks for listening')]),
    ],
  },
  {
    id: 'interview', name: 'Interview', forWho: 'A host and one guest, side by side', hero: 0,
    scenes: () => [
      scene('Side by side', [bg('@background'), L('person', { name: 'Host', x: 3, y: 15, w: 46, h: 62, radius: 14, props: { bind: 'host', nameTag: true } }), L('person', { name: 'Guest', x: 51, y: 15, w: 46, h: 62, radius: 14, props: { bind: 'guest-1', nameTag: true } }), lowerThird('Guest name, what they do'), logo()]),
      scene('Guest spotlight', [bg('@background'), L('person', { name: 'Speaker', x: 0, y: 0, w: 100, h: 100, props: { bind: 'speaker', nameTag: true } })]),
    ],
  },
  {
    id: 'webinar', name: 'Webinar or class', forWho: 'Slides or a demo with the presenter in the corner', hero: 1,
    scenes: () => [
      scene('Welcome', [bg('@primary'), L('text', { name: 'Title', x: 8, y: 36, w: 84, h: 20, props: { text: 'Session title', size: 5.5, color: '@background', weight: 700, align: 'center', font: '@heading' } }), L('text', { name: 'Starts soon', x: 8, y: 58, w: 84, h: 8, props: { text: 'We start in a few minutes', size: 2.2, color: '@surface', weight: 500, align: 'center' } })]),
      scene('Slides', [bg('@background'), L('screen', { x: 0, y: 0, w: 76, h: 100 }), L('person', { name: 'Presenter', x: 77, y: 4, w: 21, h: 28, radius: 12, props: { bind: 'host', nameTag: true } }), L('grid', { x: 77, y: 35, w: 21, h: 60 })]),
      scene('Q&A', [bg('@background'), L('grid', { x: 3, y: 5, w: 94, h: 78 }), lowerThird('Questions? Put them in the chat')]),
    ],
  },
  {
    id: 'gaming', name: 'Gaming', forWho: 'Gameplay full screen with your webcam on top', hero: 1,
    scenes: () => [
      scene('Starting soon', [bg('@background'), title('Starting soon'), L('text', { name: 'Handle', x: 8, y: 62, w: 84, h: 8, props: { text: '@yourchannel', size: 2.2, color: '@accent', weight: 600, align: 'center' } })]),
      scene('Gameplay', [L('display', { name: 'Game' }), L('camera', { name: 'Webcam', x: 74, y: 66, w: 24, h: 30, radius: 14 }), L('grid', { name: 'Guests', x: 2, y: 66, w: 30, h: 30 })]),
      scene('Just chatting', [bg('@background'), L('camera', { name: 'Webcam', x: 3, y: 5, w: 62, h: 90, radius: 16 }), L('web', { name: 'Alerts or chat widget', x: 67, y: 5, w: 30, h: 90 })]),
      scene('Be right back', [bg('@background'), title('Be right back')]),
    ],
  },
  {
    id: 'talk', name: 'Talk show or panel', forWho: 'A host with a rotating panel of guests', hero: 0,
    scenes: () => [
      scene('Panel', [bg('@background'), L('person', { name: 'Host', x: 3, y: 6, w: 40, h: 74, radius: 14, props: { bind: 'host', nameTag: true } }), L('grid', { name: 'Panel', x: 45, y: 6, w: 52, h: 74 }), lowerThird('Tonight’s topic'), logo({ y: 84 })]),
      scene('Speaker', [bg('@background'), L('person', { name: 'Speaker', x: 0, y: 0, w: 100, h: 100, props: { bind: 'speaker', nameTag: true } }), lowerThird('Tonight’s topic')]),
    ],
  },
  {
    id: 'service', name: 'Church or live event', forWho: 'A main camera with words and announcements on screen', hero: 2,
    scenes: () => [
      scene('Welcome', [bg('@background'), title('Welcome'), L('slideshow', { name: 'Announcements', x: 30, y: 62, w: 40, h: 28 })]),
      scene('Main', [L('camera', { name: 'Main camera', x: 0, y: 0, w: 100, h: 100, radius: 0 }), lowerThird('Speaker name')]),
      scene('Words on screen', [L('camera', { name: 'Main camera', x: 0, y: 0, w: 100, h: 100, radius: 0 }), L('text', { name: 'Lyrics', x: 6, y: 72, w: 88, h: 22, radius: 12, props: { text: 'Words go here', size: 3.2, color: '#ffffff', weight: 600, align: 'center', background: '#000000aa' } })]),
    ],
  },
];

export const blankScene = (n: number): Scene => scene(`Scene ${n}`, [newLayer('grid')]);
