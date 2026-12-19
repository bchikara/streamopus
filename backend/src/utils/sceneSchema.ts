import { randomUUID } from 'crypto';
import { FONTS } from './brandSchema';
import { bool, colour, media, num, oneOf, str } from './sceneFields';
import { alertLayerProps } from './alertLayer';
import { ART_IDS, ART_VARIANTS, STINGER_ARTS, WIDGET_STYLES } from './packArt';
import { themeLayerProps } from './themeLayer';
import { parseEmbed } from './embedSource';
import { liveSourceProps } from './liveSourceProps';
import { layerPackTag, scenePackTag, type LayerPackTag, type ScenePackTag } from './packTags';

/**
 * Scenes made of layers (OBS-style, docs/setups/06-customization-obs-streamlabs.md).
 * Positions are percent of the 16:9 canvas so the same scene renders at any
 * size. Everything from the editor goes through `sanitizeScenes` before it is
 * saved: numbers are clamped, text is capped, and media must be Cue's own
 * asset address or https, because the stream renderer will draw it.
 */

export const LAYER_TYPES = [
  'person', 'grid', 'screen', // people in the call
  'camera', 'display', 'audio', 'desktop', // the host's own devices: any webcam or capture card, screen/window/tab, extra mic, game or desktop sound
  'image', 'slideshow', 'video', 'text', 'color', 'web', 'widget', // media, graphics and widgets
  'scene', // another scene of the same setup drawn inside this one (OBS Scene source)
  'alerts', // follows, subs, tips, raids and chat commands shown one at a time (utils/alertLayer.ts)
  'theme', // one screen of an imported show pack, drawn in the sandboxed pack frame (docs/THEME_PACKS.md 5.3)
] as const;
export type LayerType = (typeof LAYER_TYPES)[number];

export interface Crop { t: number; r: number; b: number; l: number }
export interface Layer {
  id: string; type: LayerType; name: string;
  x: number; y: number; w: number; h: number; rotation: number;
  crop: Crop; opacity: number; radius: number; visible: boolean; locked: boolean;
  flipH: boolean; flipV: boolean; volume: number; muted: boolean;
  filters: Filter[];
  props: Record<string, string | number | boolean>;
  /** Owned by a show pack (utils/packTags.ts). */
  pack?: LayerPackTag;
}
/** OBS-style filters on a source, applied in order, each switchable. */
export type Filter = { id: string } & (
  | { type: 'color'; on: boolean; brightness: number; contrast: number; saturation: number; hue: number }
  | { type: 'blur'; on: boolean; amount: number }
  | { type: 'chroma'; on: boolean; key: 'green' | 'blue'; strength: number }
  | { type: 'mask'; on: boolean; shape: 'circle' | 'rounded' | 'pill' | 'hexagon' | 'diamond' }
  | { type: 'shadow'; on: boolean; size: number; color: string });
/** How a scene comes on screen (OBS transitions), and the key that switches to it live. */
/** `art`: a show pack's procedural stinger (utils/packArt.ts), played instead of a video `src`. */
export interface Transition { type: 'cut' | 'fade' | 'slide' | 'stinger'; ms: number; src: string; cutAt: number; art?: string }
/** Where a layer sits on the 9:16 canvas when the host placed it by hand (frontend lib/stage/vertical.ts). */
export type Placement = Partial<Pick<Layer, 'x' | 'y' | 'w' | 'h' | 'rotation' | 'crop' | 'visible'>>;
export interface Scene { id: string; name: string; layers: Layer[]; transition?: Transition; hotkey?: string; nested?: Scene[]; vertical?: Record<string, Placement>; square?: Record<string, Placement>; pack?: ScenePackTag }

/** Widgets Cue draws itself (docs/setups/07); platform widgets come in as web layers. */
/** What a timer widget counts from (utils/showClock.ts). */
export const TIMER_FROM = ['live', 'take'] as const;
export const WIDGET_KINDS = ['countdown', 'clock', 'timer', 'lowerThird', 'ticker', 'goal', 'custom', 'title', 'social', 'whiteboard', 'art', 'code', 'model'] as const;
/** Animated in and out (frontend lib/stage/motion.ts) and the media carousel's transitions (lib/stage/carousel.ts). */
export const MOTION_STYLES = ['none', 'fade', 'slideLeft', 'slideBottom', 'wipe', 'pop', 'type'] as const;
export const CAROUSEL_TRANSITIONS = ['cut', 'fade', 'slide', 'wipe'] as const;
const SOCIAL_PLATFORMS = ['youtube', 'twitch', 'x', 'instagram', 'tiktok', 'linkedin', 'website'] as const;
/** Layers that are drawn as graphics and may animate in and out. */
const ANIMATED: readonly LayerType[] = ['image', 'slideshow', 'video', 'text', 'color', 'web', 'widget'];
/** The video editor's title templates (frontend lib/edit/titles.ts): which one, and how its lower third is drawn. */
export const TITLE_LOOKS = ['opening', 'lower', 'chapter', 'end', 'quote'] as const;
export const TITLE_STYLES = ['brand', 'bar', 'pill', 'box', 'minimal'] as const;

const MAX_SCENES = 30;
const MAX_LAYERS = 40;
export const MAX_SLIDES = 60;

const id = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : randomUUID());
/** A brand font token or one of the loadable fonts; empty = the brand's body font. */
const fontProp = (v: unknown) => (v === '@heading' || v === '@body' || (FONTS as readonly string[]).includes(String(v)) ? String(v) : '');

function props(type: LayerType, p: Record<string, unknown>): Layer['props'] {
  switch (type) {
    case 'person': return { bind: /^(host|host-phone|speaker|guest-\d{1,2}|user:(phone:)?[0-9a-f]{24})$/.test(String(p.bind)) ? String(p.bind) : 'host', nameTag: bool(p.nameTag, true), mirror: bool(p.mirror, false) };
    case 'grid': return {
      nameTags: bool(p.nameTags, true), layout: oneOf(p.layout, ['auto', 'spotlight', 'row', 'speaker'] as const, 'auto'),
      fit: oneOf(p.fit, ['fill', 'fit'] as const, 'fill'), edge: bool(p.edge, false), avoid: bool(p.avoid, true), mirror: bool(p.mirror, false),
    };
    // `pick`: which screen shared at once it shows, 0 = the first (live-multi-screenshare); only kept when set.
    case 'screen': return { fit: oneOf(p.fit, ['contain', 'cover'] as const, 'contain'), ...(p.pick !== undefined && Number(p.pick) > 0 ? { pick: Math.round(num(p.pick, 0, 5, 0)) } : {}) };
    case 'image': return { src: media(p.src), fit: oneOf(p.fit, ['contain', 'cover'] as const, 'contain') };
    // `sound`: a Sound file source (MP3, WAV, M4A), heard and never drawn; same element and mixer path as a video's sound.
    case 'video': return { src: media(p.src), loop: bool(p.loop, true), muted: bool(p.muted, true), fit: oneOf(p.fit, ['contain', 'cover'] as const, 'cover'), sound: bool(p.sound, false) };
    case 'text': return {
      text: str(p.text, 500, 'Text'), size: num(p.size, 0.5, 20, 3), color: colour(p.color, '#ffffff'), font: fontProp(p.font),
      weight: num(p.weight, 300, 900, 600), align: oneOf(p.align, ['left', 'center', 'right'] as const, 'left'),
      background: colour(p.background, '#00000000'),
    };
    case 'color': return { color: colour(p.color, '#121316'), stroke: colour(p.stroke, '#000000'), strokeWidth: num(p.strokeWidth, 0, 40, 0) };
    case 'camera': return { device: str(p.device, 120), deviceId: str(p.deviceId, 200), audioDevice: str(p.audioDevice, 120), audioDeviceId: str(p.audioDeviceId, 200), mirror: bool(p.mirror, false), fit: oneOf(p.fit, ['contain', 'cover'] as const, 'cover') };
    case 'desktop': return {};
    // `empty: 'people'`: with nothing shared, the people fill this frame instead (frontend lib/stage/noShare.ts). Only kept when set.
    case 'display': return { fit: oneOf(p.fit, ['contain', 'cover'] as const, 'contain'), audio: bool(p.audio, true), ...(p.empty === 'people' ? { empty: 'people' } : {}) };
    case 'audio': return { device: str(p.device, 120), deviceId: str(p.deviceId, 200) };
    case 'slideshow': {
      // Up to 60 pictures (a PDF deck imports one per page). `advance`: on a timer, or by the host's clicks (`index`, set live per session).
      const srcs = str(p.srcs, 5000).split('|').map(media).filter(Boolean).slice(0, MAX_SLIDES).join('|');
      return {
        srcs, seconds: num(p.seconds, 2, 120, 8), fit: oneOf(p.fit, ['contain', 'cover'] as const, 'contain'),
        advance: oneOf(p.advance, ['auto', 'click'] as const, 'auto'), index: Math.round(num(p.index, 0, MAX_SLIDES - 1, 0)),
        transition: oneOf(p.transition, CAROUSEL_TRANSITIONS, 'cut'),
      };
    }
    case 'web': {
      const url = str(p.url, 500);
      // A video or slides embed (utils/embedSource.ts): only an allowed host's link is kept; the frame address is rebuilt from its id when drawn.
      if (p.embed !== undefined && p.embed !== '') {
        const e = parseEmbed(url);
        return { url: e ? url : '', widget: '', embed: e?.provider ?? 'link', sound: bool(p.sound, false) };
      }
      return { url: /^https:\/\/\S+$/.test(url) ? url : '', widget: str(p.widget, 40) };
    }
    case 'alerts': return alertLayerProps(p);
    case 'theme': return themeLayerProps(p);
    case 'scene': return { sceneId: /^[\w-]{1,40}$/.test(String(p.sceneId)) ? String(p.sceneId) : '' };
    case 'widget': return {
      kind: oneOf(p.kind, WIDGET_KINDS, 'countdown'), title: str(p.title, 120), subtitle: str(p.subtitle, 160), text: str(p.text, 500),
      until: num(p.until, 0, 9e15, 0), hour12: bool(p.hour12, false), tz: /^[A-Za-z_]+(\/[A-Za-z_+-]+){0,2}$/.test(String(p.tz)) ? String(p.tz) : 'UTC', current: num(p.current, -1e9, 1e9, 0), target: num(p.target, 1, 1e9, 100),
      color: colour(p.color, '#ffffff'), accent: colour(p.accent, '#C7F000'), background: colour(p.background, '#0A0A0Acc'),
      size: num(p.size, 0.5, 20, 3), speed: num(p.speed, 5, 200, 40), html: str(p.html, 20000),
      // Only a title has these, so every other widget is cleaned exactly as before.
      ...(p.kind === 'title' ? {
        look: oneOf(p.look, TITLE_LOOKS, 'lower'), style: oneOf(p.style, TITLE_STYLES, 'brand'), font: fontProp(p.font),
        logo: bool(p.logo, false), person: /^[\w-]{1,40}$/.test(String(p.person)) ? String(p.person) : '',
      } : {}),
      // The timer source (utils/showClock.ts): counts up since the show went live or since the take started.
      ...(p.kind === 'timer' ? { from: oneOf(p.from, TIMER_FROM, 'live') } : {}),
      // The social handles widget: one at a time or all in a row, which platforms (empty = every one the brand has).
      ...(p.kind === 'social' ? {
        layout: oneOf(p.layout, ['cycle', 'row'] as const, 'cycle'), seconds: num(p.seconds, 2, 60, 5),
        only: str(p.only, 120).split(',').filter((x) => (SOCIAL_PLATFORMS as readonly string[]).includes(x)).join(','),
      } : {}),
      ...packProps(p),
      // The code and 3D sources (utils/liveSourceProps.ts): their starting look; the live state rides on the session.
      ...liveSourceProps(p),
    };
  }
}

/** Show pack fields (utils/packArt.ts): which art piece and its time of day, and a lower third's own style (else the brand's). Only kept when set. */
function packProps(p: Record<string, unknown>): Layer['props'] {
  if (p.kind === 'art') return { art: oneOf(p.art, ART_IDS, ART_IDS[0]), variant: oneOf(p.variant, ART_VARIANTS, 'dusk') };
  if (p.kind === 'lowerThird' && p.style !== undefined) return { style: oneOf(p.style, WIDGET_STYLES, 'plain') };
  return {};
}

/** A graphic's in and out animation; only kept when one is set, so other layers are cleaned exactly as before. */
function motionProps(type: LayerType, p: Record<string, unknown>): Layer['props'] {
  if (!ANIMATED.includes(type) || (p.motionIn === undefined && p.motionOut === undefined)) return {};
  const motionIn = oneOf(p.motionIn, MOTION_STYLES, 'none');
  const motionOut = oneOf(p.motionOut, MOTION_STYLES, 'none');
  if (motionIn === 'none' && motionOut === 'none') return {};
  return { motionIn, motionOut, motionMs: num(p.motionMs, 100, 3000, 500), motionDelay: num(p.motionDelay, 0, 2000, 0) };
}

function filter(raw: unknown): Filter | null {
  if (!raw || typeof raw !== 'object') return null;
  const f = raw as Record<string, unknown>;
  const on = bool(f.on, true);
  const fid = typeof f.id === 'string' && /^[\w-]{1,24}$/.test(f.id) ? f.id : randomUUID().slice(0, 8);
  switch (f.type) {
    case 'color': return { id: fid, type: 'color', on, brightness: num(f.brightness, -1, 1, 0), contrast: num(f.contrast, -1, 1, 0), saturation: num(f.saturation, -1, 1, 0), hue: num(f.hue, -180, 180, 0) };
    case 'blur': return { id: fid, type: 'blur', on, amount: num(f.amount, 0, 40, 6) };
    case 'chroma': return { id: fid, type: 'chroma', on, key: oneOf(f.key, ['green', 'blue'] as const, 'green'), strength: num(f.strength, 1, 10, 4) };
    case 'mask': return { id: fid, type: 'mask', on, shape: oneOf(f.shape, ['circle', 'rounded', 'pill', 'hexagon', 'diamond'] as const, 'circle') };
    case 'shadow': return { id: fid, type: 'shadow', on, size: num(f.size, 0, 60, 16), color: colour(f.color, '#000000aa') };
    default: return null;
  }
}

function transition(raw: unknown): Transition {
  const t = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const art = (STINGER_ARTS as readonly string[]).includes(String(t.art)) ? String(t.art) : '';
  return { type: oneOf(t.type, ['cut', 'fade', 'slide', 'stinger'] as const, 'fade'), ms: num(t.ms, 0, 5000, 300), src: media(t.src), cutAt: num(t.cutAt, 0, 10000, 500), ...(art ? { art } : {}) };
}

function layer(raw: unknown): Layer | null {
  if (!raw || typeof raw !== 'object') return null;
  const l = raw as Record<string, unknown>;
  const type = oneOf(l.type, LAYER_TYPES, 'color');
  if (!LAYER_TYPES.includes(l.type as LayerType)) return null;
  const c = (l.crop && typeof l.crop === 'object' ? l.crop : {}) as Record<string, unknown>;
  const rawProps = (l.props && typeof l.props === 'object' ? l.props : {}) as Record<string, unknown>;
  return {
    id: id(l.id), type, name: str(l.name, 60, type),
    x: num(l.x, -100, 200, 0), y: num(l.y, -100, 200, 0), w: num(l.w, 0.5, 300, 100), h: num(l.h, 0.5, 300, 100),
    rotation: num(l.rotation, -360, 360, 0),
    crop: { t: num(c.t, 0, 90, 0), r: num(c.r, 0, 90, 0), b: num(c.b, 0, 90, 0), l: num(c.l, 0, 90, 0) },
    opacity: num(l.opacity, 0, 1, 1), radius: num(l.radius, 0, 50, 0),
    visible: bool(l.visible, true), locked: bool(l.locked, false),
    flipH: bool(l.flipH, false), flipV: bool(l.flipV, false), volume: num(l.volume, 0, 1, 1), muted: bool(l.muted, false),
    filters: Array.isArray(l.filters) ? l.filters.slice(0, 10).map(filter).filter((f): f is Filter => f !== null) : [],
    props: { ...props(type, rawProps), ...motionProps(type, rawProps) },
    ...(layerPackTag(l.pack) ? { pack: layerPackTag(l.pack) } : {}),
  };
}

/** One layer cleaned with the scene rules, or null when it is not a layer (the video editor's overlays, utils/editSchema). */
export const sanitizeLayer = (raw: unknown): Layer | null => layer(raw);

/** Per-layer 9:16 or 1:1 placement, only for layers that exist, each field clamped like a layer's. */
function verticalPlacement(raw: unknown, layers: Layer[]): Record<string, Placement> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, Placement> = {};
  for (const [lid, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!layers.some((l) => l.id === lid) || !v || typeof v !== 'object') continue;
    const p = v as Record<string, unknown>;
    const o: Placement = {};
    if (p.x !== undefined) o.x = num(p.x, -100, 200, 0);
    if (p.y !== undefined) o.y = num(p.y, -100, 200, 0);
    if (p.w !== undefined) o.w = num(p.w, 0.5, 300, 100);
    if (p.h !== undefined) o.h = num(p.h, 0.5, 300, 100);
    if (p.rotation !== undefined) o.rotation = num(p.rotation, -360, 360, 0);
    if (p.visible !== undefined) o.visible = bool(p.visible, true);
    if (p.crop && typeof p.crop === 'object') {
      const c = p.crop as Record<string, unknown>;
      o.crop = { t: num(c.t, 0, 90, 0), r: num(c.r, 0, 90, 0), b: num(c.b, 0, 90, 0), l: num(c.l, 0, 90, 0) };
    }
    if (Object.keys(o).length) out[lid] = o;
  }
  return Object.keys(out).length ? out : undefined;
}

export function sanitizeScenes(input: unknown): Scene[] | string {
  if (!Array.isArray(input)) return 'Scenes must be a list.';
  if (input.length === 0) return 'Keep at least one scene.';
  if (input.length > MAX_SCENES) return `A setup can hold up to ${MAX_SCENES} scenes.`;
  const scenes: Scene[] = [];
  for (const raw of input) {
    const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const layers = Array.isArray(s.layers) ? s.layers : [];
    if (layers.length > MAX_LAYERS) return `A scene can hold up to ${MAX_LAYERS} layers.`;
    const hotkey = typeof s.hotkey === 'string' && /^[a-z0-9]$|^F([1-9]|1[0-2])$/i.test(s.hotkey) ? s.hotkey : '';
    const clean = layers.map(layer).filter((x): x is Layer => x !== null);
    const vertical = verticalPlacement(s.vertical, clean);
    const square = verticalPlacement(s.square, clean);
    scenes.push({ id: id(s.id), name: str(s.name, 60, 'Scene') || 'Scene', layers: clean, transition: transition(s.transition), hotkey, ...(vertical ? { vertical } : {}), ...(square ? { square } : {}), ...(scenePackTag(s.pack) ? { pack: scenePackTag(s.pack) } : {}) });
  }
  return scenes;
}

/** The scenes a scene shows through Scene sources (nested up to three deep), so the stream can draw them. */
export function withNested(scene: Scene, all: Scene[]): Scene {
  const found = new Map<string, Scene>();
  const walk = (s: Scene, depth: number) => {
    if (depth > 3) return;
    for (const l of s.layers) {
      const id = l.type === 'scene' ? String(l.props.sceneId) : '';
      const child = id && id !== scene.id ? all.find((x) => x.id === id) : undefined;
      if (child && !found.has(child.id)) { found.set(child.id, child); walk(child, depth + 1); }
    }
  };
  walk(scene, 1);
  return found.size ? { ...scene, nested: Array.from(found.values()) } : scene;
}

/** A new setup starts with one Live scene: everyone on stage in a grid. */
export function defaultScenes(): Scene[] {
  return [{
    id: randomUUID(), name: 'Live',
    layers: [{ id: randomUUID(), type: 'grid', name: 'Everyone on stage', x: 1.25, y: 2.22, w: 97.5, h: 95.56, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, flipH: false, flipV: false, volume: 1, muted: false, filters: [], props: { nameTags: true, layout: 'auto', fit: 'fill', edge: false, avoid: true } }],
    transition: { type: 'fade', ms: 300, src: '', cutAt: 500 }, hotkey: '1',
  }];
}
