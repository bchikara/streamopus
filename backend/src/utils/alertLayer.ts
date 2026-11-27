import { ALERT_KINDS, type AlertEvent, type AlertKind } from './alertEvent';
import { bool, colour, media, num, str } from './sceneFields';

/**
 * The scene's Alerts layer: one template per kind (text pattern, colour,
 * seconds on screen, optional sound, on/off), plus the shared look and the
 * read-aloud switch (off by default). The server reads the on-air scene's
 * layer to time the queue and decide whether to speak; the renderers draw it
 * (frontend lib/stage/alerts.ts mirrors this). Flat props, like every layer.
 */

export interface AlertTemplate { on: boolean; text: string; color: string; ms: number; sound: string }

export const ALERT_TEMPLATE_DEFAULTS: Record<AlertKind, Omit<AlertTemplate, 'sound' | 'on'>> = {
  follow: { text: '{name} just followed', color: '#C7F000', ms: 5000 },
  subscribe: { text: '{name} just subscribed', color: '#5CE1E6', ms: 6000 },
  tip: { text: '{name} tipped {amount}', color: '#FFD23F', ms: 7000 },
  raid: { text: '{name} is raiding with {amount} viewers', color: '#FF8A3D', ms: 8000 },
  command: { text: '{name} used {message}', color: '#FFFFFF', ms: 4000 },
};
export const ALERT_MS = { min: 2000, max: 20000 } as const;
export const ALERT_TEXT_MAX = 120;

/** Cleaned props of an Alerts layer (utils/sceneSchema.ts calls this). */
export function alertLayerProps(p: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {
    readAloud: bool(p.readAloud, false),
    textColor: colour(p.textColor, '#ffffff'),
    background: colour(p.background, '#0A0A0Aee'),
    size: num(p.size, 0.5, 20, 3),
  };
  for (const k of ALERT_KINDS) {
    const d = ALERT_TEMPLATE_DEFAULTS[k];
    out[`${k}On`] = bool(p[`${k}On`], true);
    out[`${k}Text`] = str(p[`${k}Text`], ALERT_TEXT_MAX, d.text) || d.text;
    out[`${k}Color`] = colour(p[`${k}Color`], d.color);
    out[`${k}Ms`] = Math.round(num(p[`${k}Ms`], ALERT_MS.min, ALERT_MS.max, d.ms));
    out[`${k}Sound`] = media(p[`${k}Sound`]);
  }
  return out;
}

/** One kind's template from a layer's props (defaults for anything missing). */
export function alertTemplate(props: Record<string, unknown>, kind: AlertKind): AlertTemplate {
  const c = alertLayerProps(props);
  return { on: c[`${kind}On`] === true, text: String(c[`${kind}Text`]), color: String(c[`${kind}Color`]), ms: Number(c[`${kind}Ms`]), sound: String(c[`${kind}Sound`]) };
}

interface LayerLike { type: string; visible: boolean; props: Record<string, unknown> }

/** The scene's first shown Alerts layer, or null. */
export function findAlertLayer(scene: { layers: LayerLike[] } | null | undefined): LayerLike | null {
  return scene?.layers.find((l) => l.type === 'alerts' && l.visible) ?? null;
}

/** An amount as shown: money in its currency, anything else as a whole number. */
export function formatAmount(amount: number | undefined, currency?: string): string {
  if (amount === undefined) return '';
  if (currency) {
    try { return new Intl.NumberFormat('en', { style: 'currency', currency }).format(amount); } catch { /* unknown code: plain number */ }
  }
  return new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(amount);
}

/** A template's pattern filled in: {name}, {amount}, {message}. */
export function formatAlert(pattern: string, e: Pick<AlertEvent, 'name' | 'amount' | 'currency' | 'message'>): string {
  return pattern
    .replace(/\{name\}/g, e.name)
    .replace(/\{amount\}/g, formatAmount(e.amount, e.currency))
    .replace(/\{message\}/g, e.message ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}
