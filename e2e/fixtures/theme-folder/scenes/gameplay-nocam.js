import { screen } from '/themes/e2e-night-run/js/shared.js';

export function mount(ctx) {
  const el = screen(ctx, 'Live, no camera');
  el.classList.add('overlay');
  return { onThemeEnter() {}, onThemeExit() {} };
}
