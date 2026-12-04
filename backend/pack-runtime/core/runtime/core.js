// Cue's runtime shim for theme packs in the kazenomichi 1.1 format
// (docs/THEME_PACKS.md 6). Same helper API a theme imports from
// /core/runtime/core.js: URL flags, palettes, the debug overlay, a DOM helper
// and the text escaper. Written for Cue; no network, no storage.

export const params = new URLSearchParams(location.search);
export const flags = {
  static: params.get('static') === '1',
  debug: params.get('debug') === '1',
};

// A theme's palettes (manifest "palettes"); the first is the default.
export function applyPalette(name, palettes = []) {
  const p = palettes.includes(name) ? name : palettes[0];
  if (p) document.documentElement.dataset.theme = p;
  else delete document.documentElement.dataset.theme;
  return p;
}

export function initFlags() {
  const root = document.documentElement;
  root.classList.toggle('is-static', flags.static);
  root.classList.toggle('is-debug', flags.debug);
  const gsap = window.gsap;
  if (gsap && flags.static) gsap.globalTimeline.timeScale(1000);
}

export function mountDebug(stage) {
  stage.appendChild(h('<div class="debug-layer"><div class="debug-grid"></div></div>'));
}

// One element from an HTML string written by the theme. Viewer text must go through esc() first.
export function h(markup) {
  const t = document.createElement('template');
  t.innerHTML = String(markup).trim();
  return t.content.firstElementChild;
}

// "Ada · Lin · Sam +2 more" for a batch (null = private name).
export function batchNames(names, max = 5) {
  const named = names.filter(Boolean);
  const shown = named.slice(0, max);
  const more = names.length - shown.length;
  return shown.join(' · ') + (more > 0 ? `${shown.length ? ' ' : ''}+${more} more` : '');
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
