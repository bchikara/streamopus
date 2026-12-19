import { ALERT_LAYER_DEFAULTS } from './alerts';

/**
 * Scenes made of layers, OBS-style (docs/setups/06-customization-obs-streamlabs.md).
 * Mirrors backend/src/utils/sceneSchema.ts. Positions are percent of the 16:9
 * canvas; crop is percent of the layer's source trimmed from each edge.
 */

export const LAYER_TYPES = [
  'person', 'grid', 'screen',
  'camera', 'display', 'audio', 'desktop',
  'image', 'slideshow', 'video', 'text', 'color', 'web', 'widget', 'scene', 'alerts',
  'theme', // one screen of an imported show pack, drawn in the sandboxed pack frame (components/stage/PackFrame.tsx)
] as const;
export type LayerType = (typeof LAYER_TYPES)[number];

export interface Crop { t: number; r: number; b: number; l: number }
export interface Layer {
  id: string; type: LayerType; name: string;
  x: number; y: number; w: number; h: number; rotation: number;
  crop: Crop; opacity: number; radius: number; visible: boolean; locked: boolean;
  /** Mirror the layer; volume (0 to 1) and mute are the mixer's, for layers with sound. */
  flipH?: boolean; flipV?: boolean; volume?: number; muted?: boolean;
  filters?: Filter[];
  props: Record<string, string | number | boolean>;
  /** Owned by a show pack (lib/packs/look.ts): `key` names it in the pack; `edited`: the creator moved it, so pack updates leave it. */
  pack?: { key: string; edited?: boolean };
}
/** OBS-style filters on a source, applied in order, each switchable. Mirrors backend sceneSchema. */
export type Filter = { id: string } & (
  | { type: 'color'; on: boolean; brightness: number; contrast: number; saturation: number; hue: number }
  | { type: 'blur'; on: boolean; amount: number }
  | { type: 'chroma'; on: boolean; key: 'green' | 'blue'; strength: number }
  | { type: 'mask'; on: boolean; shape: 'circle' | 'rounded' | 'pill' | 'hexagon' | 'diamond' }
  | { type: 'shadow'; on: boolean; size: number; color: string });
export type FilterType = Filter['type'];
/** How a scene comes on screen (OBS transitions). */
/** `art`: a show pack's procedural stinger (lib/packs/art.ts), played instead of a video `src`. */
export interface Transition { type: 'cut' | 'fade' | 'slide' | 'stinger'; ms: number; src: string; cutAt: number; art?: string }
export const DEFAULT_TRANSITION: Transition = { type: 'fade', ms: 300, src: '', cutAt: 500 };
/** Where a layer sits on one canvas; the 9:16 canvas may override these per layer (lib/stage/vertical.ts). */
export const PLACEMENT = ['x', 'y', 'w', 'h', 'rotation', 'crop', 'visible'] as const;
export type Placement = Partial<Pick<Layer, (typeof PLACEMENT)[number]>>;
/**
 * `nested`: scenes this one shows through Scene sources, sent with the live scene. `hotkey`: switches to it live.
 * `vertical` / `square`: per-layer placement on the 9:16 / 1:1 canvas where the host moved it by hand; every other layer follows the landscape scene.
 */
export interface Scene { id: string; name: string; layers: Layer[]; transition?: Transition; hotkey?: string; nested?: Scene[]; vertical?: Record<string, Placement>; square?: Record<string, Placement>;
  /** The show pack slot this scene came from (lib/packs/look.ts); `removed`: pack layers the creator deleted, never brought back by an update. */
  pack?: { id: string; slot: string; version: string; removed?: string[] } }

/** `fit`, `fx`, `fy`: this person's own framing (Fill or Fit, crop focus in percent), set in the studio. */
export interface StagePerson { key: string; name: string; stream: MediaStream | null; cameraOn: boolean; speaking?: boolean; host?: boolean; fit?: 'fill' | 'fit'; fx?: number; fy?: number; flip?: boolean;
  /** Photo shown while the camera is off (Cue's served path or a sign-in provider's photo); initials without one. */
  photo?: string | null }

/**
 * Who appears in which layer. Person layers take the person they are bound to
 * (host, the active speaker, the nth guest, or a specific user); the first
 * grid layer takes everyone not placed elsewhere, like StreamYard's dynamic grid.
 */
export function placePeople(scene: Scene, people: StagePerson[]): Map<string, StagePerson[]> {
  const placed = new Set<string>();
  const out = new Map<string, StagePerson[]>();
  // A phone camera on stage (key `phone:<owner>`, lib/phoneCamera) is placed only by name: `host-phone` or `user:phone:<id>`, or the grid.
  const persons = people.filter((p) => !p.key.startsWith('phone:'));
  const guests = persons.filter((p) => !p.host);
  const host = persons.find((p) => p.host);
  for (const layer of scene.layers) {
    if (layer.type !== 'person' || !layer.visible) continue;
    const bind = String(layer.props.bind ?? 'host');
    const who = bind === 'host' ? host
      : bind === 'host-phone' ? (host ? people.find((p) => p.key === `phone:${host.key}`) : undefined)
        : bind === 'speaker' ? persons.find((p) => p.speaking) ?? host ?? persons[0]
          : bind.startsWith('guest-') ? guests[Number(bind.slice(6)) - 1]
            : bind.startsWith('user:') ? people.find((p) => p.key === bind.slice(5)) : undefined;
    out.set(layer.id, who ? [who] : []);
    if (who && bind !== 'speaker') placed.add(who.key);
  }
  const grid = scene.layers.find((l) => l.type === 'grid' && l.visible);
  if (grid) out.set(grid.id, people.filter((p) => !placed.has(p.key)));
  return out;
}

/** Inner box that shows only the un-cropped part of a source, scaled to fill the layer. */
export function cropBox(c: Crop): { left: string; top: string; width: string; height: string } {
  const w = Math.max(1, 100 - c.l - c.r);
  const h = Math.max(1, 100 - c.t - c.b);
  return { left: `${(-c.l / w) * 100}%`, top: `${(-c.t / h) * 100}%`, width: `${(100 / w) * 100}%`, height: `${(100 / h) * 100}%` };
}

/**
 * Which captured device a layer shows or plays: the host publishes each one
 * once as a LiveKit track named `src:<key>`, so several layers and scenes can
 * share one webcam. Null for layers that need no capture.
 */
/** Layers that are heard but never drawn. */
export const AUDIO_ONLY: readonly LayerType[] = ['audio', 'desktop'];
/** Heard but never drawn: an audio device, desktop sound, or a Sound file (a media layer with `sound`). */
export const heardOnly = (l: Pick<Layer, 'type' | 'props'>): boolean => AUDIO_ONLY.includes(l.type) || (l.type === 'video' && Boolean(l.props.sound));
/** Most pictures a slideshow holds (a PDF deck imports one per page). Mirrors backend sceneSchema. */
export const MAX_SLIDES = 60;

export function sourceKey(l: Layer): string | null {
  if (l.type === 'camera' && l.props.deviceId) return `camera:${String(l.props.deviceId)}${l.props.audioDeviceId ? `+${String(l.props.audioDeviceId)}` : ''}`;
  if (l.type === 'audio' && l.props.deviceId) return `audio:${String(l.props.deviceId)}`;
  if (l.type === 'display') return 'display';
  if (l.type === 'desktop') return 'desktop';
  return null;
}

/** Every widget prop with its default; kind-specific values are set when one is added. */
export const WIDGET_DEFAULTS: Layer['props'] = {
  kind: 'countdown', title: '', subtitle: '', text: '', until: 0, hour12: false, tz: 'UTC', current: 0, target: 100,
  color: '#ffffff', accent: '#C7F000', background: '#0A0A0Acc', size: 3, speed: 40, html: '',
};

let counter = 0;
export const newId = () => `l${Date.now().toString(36)}${(counter++).toString(36)}`;

export function newLayer(type: LayerType, at: Partial<Layer> = {}): Layer {
  const base: Layer = { id: newId(), type, name: type, x: 30, y: 30, w: 40, h: 40, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props: {} };
  const byType: Record<LayerType, Partial<Layer>> = {
    person: { name: 'Host camera', w: 30, h: 30, props: { bind: 'host', nameTag: true } },
    grid: { name: 'Everyone on stage', x: 1.25, y: 2.22, w: 97.5, h: 95.56, props: { nameTags: true, layout: 'auto', fit: 'fill', edge: false, avoid: true } },
    screen: { name: 'Screen share', x: 0, y: 0, w: 100, h: 100, props: { fit: 'contain' } },
    image: { name: 'Image', w: 20, h: 20, props: { src: '', fit: 'contain' } },
    video: { name: 'Video', w: 40, h: 40, props: { src: '', loop: true, muted: true, fit: 'cover', sound: false } },
    text: { name: 'Text', x: 5, y: 80, w: 50, h: 10, props: { text: 'Your text', size: 3, color: '#ffffff', weight: 600, align: 'left', background: '#00000000' } },
    // A new shape starts as a visible lime box with an outline in the middle; Fill (Layout) makes it a background.
    color: { name: 'Shape', x: 38, y: 30, w: 24, h: 40, props: { color: '#C7F000', stroke: '#000000', strokeWidth: 6 } },
    camera: { name: 'Webcam', x: 66, y: 60, w: 30, h: 33.75, radius: 16, props: { device: '', deviceId: '', audioDevice: '', audioDeviceId: '', mirror: false, fit: 'cover' } },
    desktop: { name: 'Game or desktop audio', x: 2, y: 88, w: 14, h: 8, props: {} },
    display: { name: 'Screen capture', x: 0, y: 0, w: 100, h: 100, props: { fit: 'contain', audio: true } },
    audio: { name: 'Audio input', x: 2, y: 88, w: 14, h: 8, props: { device: '', deviceId: '' } },
    slideshow: { name: 'Slideshow', w: 40, h: 40, props: { srcs: '', seconds: 8, fit: 'contain', advance: 'auto', index: 0, transition: 'fade' } },
    web: { name: 'Web page', w: 40, h: 40, props: { url: '', widget: '' } },
    scene: { name: 'Scene', x: 0, y: 0, w: 100, h: 100, props: { sceneId: '' } },
    widget: { name: 'Widget', x: 30, y: 40, w: 40, h: 20, props: { ...WIDGET_DEFAULTS } },
    // Top centre, where stream alerts usually pop (Streamlabs' alert box default).
    alerts: { name: 'Alerts', x: 25, y: 6, w: 50, h: 18, props: { ...ALERT_LAYER_DEFAULTS } },
    // Made only by applying an imported pack (lib/packs/imported.ts); full canvas.
    theme: { name: 'Show pack screen', x: 0, y: 0, w: 100, h: 100, props: { key: '', slot: 'startingSoon', overlay: false, palette: '', still: '', loop: '', background: '#0A0A0A' } },
  };
  return { ...base, ...byType[type], ...at };
}
