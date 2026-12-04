import type { PackManifest, ImportSlot } from './packManifest';

/**
 * The security headers and the two small pages of the pack origin
 * (docs/THEME_PACKS.md 5.2). Pure, so utils/__checks__/pack-origin.check.ts
 * can pin every directive.
 *
 * Two frames, both `sandbox="allow-scripts"` (opaque origin: no cookies,
 * storage or parent DOM), both on PACK_CONTENT_ORIGIN:
 * - the host (`/h/<key>/<slot>`): Cue's own script. It relays the bridge
 *   between the app and the pack, and its `frame-src` allows only the pack's
 *   own path, so the pack cannot navigate its frame to another site;
 * - the pack (`/p/<key>/_cue/<slot>`): the pack's code with the runtime shim,
 *   no network (`connect-src 'none'`), assets only from its own path.
 */

export const PERMISSIONS_POLICY = [
  'accelerometer', 'autoplay', 'bluetooth', 'browsing-topics', 'camera', 'clipboard-read', 'clipboard-write',
  'display-capture', 'encrypted-media', 'fullscreen', 'gamepad', 'geolocation', 'gyroscope', 'hid', 'identity-credentials-get',
  'idle-detection', 'local-fonts', 'magnetometer', 'microphone', 'midi', 'otp-credentials', 'payment', 'picture-in-picture',
  'publickey-credentials-create', 'publickey-credentials-get', 'screen-wake-lock', 'serial', 'storage-access', 'usb',
  'window-management', 'xr-spatial-tracking',
].map((f) => `${f}=()`).join(', ');

/** Headers every pack origin answer carries. */
export function baseHeaders(): Record<string, string> {
  return {
    'Permissions-Policy': PERMISSIONS_POLICY,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    // Module scripts and fonts are fetched with CORS from an opaque origin ("null"): no credentials, ever.
    'Access-Control-Allow-Origin': '*',
    'X-DNS-Prefetch-Control': 'off',
  };
}

const LOCKED = "connect-src 'none'; worker-src 'none'; object-src 'none'; manifest-src 'none'; form-action 'none'; base-uri 'none'";

/** CSP for anything under a pack's own path, including its scene page. */
export function packCsp(origin: string, key: string): string {
  const own = `${origin}/p/${key}/`;
  return [
    "default-src 'none'",
    `script-src ${own} ${origin}/core/runtime/ ${origin}/vendor/gsap/`,
    `style-src ${own} ${origin}/core/runtime/ 'unsafe-inline'`,
    `img-src ${own} data: blob:`,
    `font-src ${own} data:`,
    `media-src ${own} blob:`,
    "frame-src 'none'", "child-src 'none'",
    LOCKED,
    'sandbox allow-scripts',
  ].join('; ');
}

/** CSP for the host page: only Cue's host script; it may frame only this pack's path. */
export function hostCsp(origin: string, key: string, ancestors: string[]): string {
  return [
    "default-src 'none'",
    `script-src ${origin}/core/host/`,
    "style-src 'unsafe-inline'",
    `frame-src ${origin}/p/${key}/`,
    LOCKED,
    `frame-ancestors ${ancestors.length ? ancestors.join(' ') : "'none'"}`,
    'sandbox allow-scripts',
  ].join('; ');
}

/** CSP for the runtime files themselves (scripts and styles are never documents). */
export const RUNTIME_CSP = "default-src 'none'; sandbox";

/** JSON safe inside a <script type="application/json"> block (no `</script>` breakout, no HTML comment tricks). */
export function jsonForHtml(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

const attr = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** What the runtime shim gets of the manifest (no keys, no ids that grant anything). */
export function shimConfig(m: PackManifest, slot: ImportSlot, base: string): Record<string, unknown> {
  const entry = m.slots[slot]?.entry ?? '';
  return {
    contract: m.contract, slot, overlay: Boolean(m.slots[slot]?.overlay), entry: `${base}${entry}`, base,
    theme: { id: m.id, name: m.name, version: m.version, accent: m.accent, tokens: m.tokens, palettes: m.palettes, copy: m.copy, webcam: m.webcam, chatSlot: m.chatSlot, moments: m.moments, lowerThirds: m.lowerThirds, ticker: m.ticker, options: m.options, css: m.css, legal: m.legal },
  };
}

/** The pack's scene page: Cue's shell, the pack's styles, the guard, GSAP, then the boot module. */
export function shellHtml(m: PackManifest, slot: ImportSlot, base: string): string {
  const css = m.css.map((c) => `<link rel="stylesheet" href="${attr(base + c)}">`).join('');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Scene</title>'
    + '<link rel="stylesheet" href="/core/runtime/shell.css">' + css
    + `<script type="application/json" id="cue-pack">${jsonForHtml(shimConfig(m, slot, base))}</script>`
    + '<script src="/core/runtime/guard.js"></script><script src="/vendor/gsap/gsap.min.js"></script><script src="/vendor/gsap/CustomEase.min.js"></script>'
    + '</head><body><div class="stage"></div><script type="module" src="/core/runtime/cue-boot.js"></script></body></html>';
}

/** The host page: the pack frame and Cue's relay script. */
export function hostHtml(key: string, slot: ImportSlot): string {
  const src = `/p/${key}/_cue/${slot}`;
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Pack</title>'
    + '<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}iframe{border:0;width:1920px;height:1080px;transform-origin:0 0;position:absolute;left:0;top:0;background:transparent}</style>'
    + `</head><body><iframe id="pack" title="Show pack" sandbox="allow-scripts" allow="" referrerpolicy="no-referrer" scrolling="no" src="${attr(src)}"></iframe>`
    + '<script src="/core/host/host.js"></script></body></html>';
}
