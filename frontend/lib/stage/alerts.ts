import type { Layer, Scene } from './scene';

/**
 * Stream alerts (follows, subs, tips, raids, chat commands) drawn by the
 * scene's Alerts layer. Mirrors backend utils/alertLayer.ts (templates) and
 * services/alerts/alertPipeline.ts (the `alerts` data message). The server
 * plays one alert at a time; each renderer (stream page, studio program)
 * fills the on-air layer's template for it. The saved scene never changes:
 * the playing alert is applied to a copy as `live*` props. Pure.
 */

export const ALERT_KINDS = ['follow', 'subscribe', 'tip', 'raid', 'command'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export const ALERT_KIND_LABEL: Record<AlertKind, string> = { follow: 'Follow', subscribe: 'Subscribe', tip: 'Tip', raid: 'Raid', command: 'Command' };
export const ALERTS_TOPIC = 'alerts';
export const ALERT_MS = { min: 2000, max: 20000 } as const;

export interface AlertEventView { kind: AlertKind; name: string; amount?: number; currency?: string; message?: string; source: string }
/** A playing alert as this client holds it: `at` and `until` on the local clock (it came as a data message). */
export interface AlertCue { id: string; event: AlertEventView; at: number; until: number; speech: string | null }

export interface AlertTemplate { on: boolean; text: string; color: string; ms: number; sound: string }

export const ALERT_TEMPLATE_DEFAULTS: Record<AlertKind, { text: string; color: string; ms: number }> = {
  follow: { text: '{name} just followed', color: '#C7F000', ms: 5000 },
  subscribe: { text: '{name} just subscribed', color: '#5CE1E6', ms: 6000 },
  tip: { text: '{name} tipped {amount}', color: '#FFD23F', ms: 7000 },
  raid: { text: '{name} is raiding with {amount} viewers', color: '#FF8A3D', ms: 8000 },
  command: { text: '{name} used {message}', color: '#FFFFFF', ms: 4000 },
};

/** Every Alerts layer prop with its default (read aloud off). */
export const ALERT_LAYER_DEFAULTS: Layer['props'] = {
  readAloud: false, textColor: '#ffffff', background: '#0A0A0Aee', size: 3,
  ...Object.fromEntries(ALERT_KINDS.flatMap((k) => [
    [`${k}On`, true], [`${k}Text`, ALERT_TEMPLATE_DEFAULTS[k].text], [`${k}Color`, ALERT_TEMPLATE_DEFAULTS[k].color], [`${k}Ms`, ALERT_TEMPLATE_DEFAULTS[k].ms], [`${k}Sound`, ''],
  ])),
};

export function alertTemplate(props: Layer['props'], kind: AlertKind): AlertTemplate {
  const d = ALERT_TEMPLATE_DEFAULTS[kind];
  const ms = Number(props[`${kind}Ms`]);
  return {
    on: props[`${kind}On`] !== false,
    text: typeof props[`${kind}Text`] === 'string' && props[`${kind}Text`] ? String(props[`${kind}Text`]) : d.text,
    color: typeof props[`${kind}Color`] === 'string' && props[`${kind}Color`] ? String(props[`${kind}Color`]) : d.color,
    ms: Number.isFinite(ms) && ms > 0 ? Math.min(ALERT_MS.max, Math.max(ALERT_MS.min, ms)) : d.ms,
    sound: typeof props[`${kind}Sound`] === 'string' ? String(props[`${kind}Sound`]) : '',
  };
}

export function formatAmount(amount: number | undefined, currency?: string): string {
  if (amount === undefined) return '';
  if (currency) {
    try { return new Intl.NumberFormat('en', { style: 'currency', currency }).format(amount); } catch { /* unknown code: plain number */ }
  }
  return new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(amount);
}

export function formatAlert(pattern: string, e: Pick<AlertEventView, 'name' | 'amount' | 'currency' | 'message'>): string {
  return pattern
    .replace(/\{name\}/g, e.name)
    .replace(/\{amount\}/g, formatAmount(e.amount, e.currency))
    .replace(/\{message\}/g, e.message ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** An `alerts` data message received at local time `now`: a new alert, a stop, or nothing usable. */
export function readAlertMessage(payload: Uint8Array, now: number): { play: AlertCue } | { stop: string } | null {
  try {
    const m = JSON.parse(new TextDecoder().decode(payload)) as unknown;
    if (!isObj(m) || typeof m.id !== 'string') return null;
    if (m.kind === 'alert-stop') return { stop: m.id };
    const e = m.event;
    if (m.kind !== 'alert' || !isObj(e) || !ALERT_KINDS.includes(e.kind as AlertKind) || typeof e.name !== 'string') return null;
    const ms = typeof m.ms === 'number' && Number.isFinite(m.ms) ? Math.min(ALERT_MS.max, Math.max(500, m.ms)) : 5000;
    const event: AlertEventView = {
      kind: e.kind as AlertKind, name: e.name.slice(0, 40), source: typeof e.source === 'string' ? e.source : 'test',
      ...(typeof e.amount === 'number' && Number.isFinite(e.amount) ? { amount: e.amount } : {}),
      ...(typeof e.currency === 'string' ? { currency: e.currency } : {}),
      ...(typeof e.message === 'string' ? { message: e.message.slice(0, 200) } : {}),
    };
    // Only the server's own clip path is played.
    const speech = typeof m.speech === 'string' && /^\/api\/sessions\/[\w-]+\/alerts\/speech\/[0-9a-f]{32}$/.test(m.speech) ? m.speech : null;
    return { play: { id: m.id, event, at: now, until: now + ms, speech } };
  } catch { return null; }
}

/** The scene with the playing alert filled into its shown Alerts layers (kinds turned off stay empty). */
export function applyAlert(scene: Scene | null, cue: AlertCue | null): Scene | null {
  if (!scene || !cue) return scene;
  let changed = false;
  const layers = scene.layers.map((l) => {
    if (l.type !== 'alerts' || !l.visible) return l;
    const tpl = alertTemplate(l.props, cue.event.kind);
    if (!tpl.on) return l;
    changed = true;
    const inText = tpl.text.includes('{message}');
    return { ...l, props: {
      ...l.props, live: cue.id, liveText: formatAlert(tpl.text, cue.event), liveMessage: inText ? '' : cue.event.message ?? '',
      liveColor: tpl.color, liveSound: tpl.sound, liveSpeech: cue.speech ?? '', liveUntil: cue.until,
    } };
  });
  return changed ? { ...scene, layers } : scene;
}
