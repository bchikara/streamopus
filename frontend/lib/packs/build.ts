import { newId, newLayer, type Layer, type LayerType, type Scene } from '../stage/scene';
import type { ArtPiece, PackArtName } from './art';
import type { PackField } from './types';

/**
 * Small builders the show pack manifests share (docs/THEME_PACKS.md). A
 * pack's scenes are ordinary layers; these only keep every colour a brand
 * token and every art layer pointing at its own pack's pieces. Positions
 * are percent of the 16:9 canvas.
 */

export type At = Partial<Layer>;
export const FULL: At = { x: 0, y: 0, w: 100, h: 100 };
const CLEAR = '#00000000';

export const layer = (type: LayerType, name: string, at: At, props: Layer['props'] = {}): Layer => {
  const base = newLayer(type);
  return { ...base, name, ...at, props: { ...base.props, ...props } };
};
export const scene = (name: string, hotkey: string, layers: Layer[]): Scene => ({ id: newId(), name, hotkey, layers });

/** The art pieces of one pack: `sky`, `frame`, `sign`, `bar`, each in brand tokens. */
export function artKit(pack: PackArtName) {
  const art = (piece: ArtPiece, name: string, at: At, props: Layer['props'] = {}): Layer =>
    layer('widget', name, { ...at, locked: piece === 'sky' }, { kind: 'art', art: `${pack}.${piece}`, color: '@text', accent: '@accent', background: '@background', ...props });
  return {
    sky: (variant: 'dusk' | 'night') => art('sky', 'Background', FULL, { variant }),
    frame: (at: At, name = 'Camera frame') => art('frame', name, at),
    sign: (title: string, subtitle: string, at: At, size: number) => art('sign', 'Sign', at, { title, subtitle, size, motionIn: 'fade', motionOut: 'fade', motionMs: 600, motionDelay: 0 }),
    bar: (name: string, title: string, text: string, at: At, size = 1.6) => art('bar', name, at, { title, text, size, motionIn: 'slideBottom', motionOut: 'slideBottom', motionMs: 500, motionDelay: 300 }),
  };
}

/** A countdown in the pack's colours. */
export const countdown = (at: At, size = 4, background = CLEAR): Layer => layer('widget', 'Countdown', { ...at, radius: 12 }, { kind: 'countdown', title: '', text: 'Here we go', color: '@text', accent: '@primary', background, size });
/** A scrolling ticker on a band of the background colour. */
export const ticker = (text: string, at: At, size = 1.8, background = '@background:cc'): Layer => layer('widget', 'Ticker', at, { kind: 'ticker', text, color: '@text', accent: '@accent', background, size, speed: 30 });
/** A plain line of text (the schedule), in the body font. */
export const line = (name: string, text: string, at: At, align: 'left' | 'center' = 'center', size = 2.2): Layer => layer('text', name, at, { text, size, color: '@primary', weight: 600, align, font: '@body', background: CLEAR });
/** Alerts in the pack's colours. */
export const alerts = (at: At): Layer => layer('alerts', 'Alerts', at, { textColor: '@text', background: '@background:e6', size: 2.2 });

/** The five words every pack lets a creator change, aimed at the layer names the builders use. */
export function standardFields(v: { channel?: string; starting: string; brb: string; ending: string; schedule: string }, extra: PackField[] = []): PackField[] {
  const channelTargets: PackField['targets'] = [{ slot: 'startingSoon', layer: 'Channel', prop: 'text' }, { slot: 'live', layer: 'Live bar', prop: 'text' }, { slot: 'ending', layer: 'Follow', prop: 'text' }];
  return [
    { key: 'channel', label: 'Your handle', value: v.channel ?? '@yourchannel', max: 40, targets: channelTargets },
    { key: 'starting', label: 'Starting soon line', value: v.starting, max: 60, targets: [{ slot: 'startingSoon', layer: 'Sign', prop: 'subtitle' }] },
    { key: 'brb', label: 'Break line', value: v.brb, max: 60, targets: [{ slot: 'brb', layer: 'Sign', prop: 'subtitle' }] },
    { key: 'ending', label: 'Ending line', value: v.ending, max: 60, targets: [{ slot: 'ending', layer: 'Sign', prop: 'subtitle' }] },
    { key: 'schedule', label: 'Schedule', value: v.schedule, max: 60, targets: [{ slot: 'offline', layer: 'Schedule', prop: 'text' }] },
    ...extra,
  ];
}
