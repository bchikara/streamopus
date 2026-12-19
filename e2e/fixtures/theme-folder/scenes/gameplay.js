import { screen } from '/themes/e2e-night-run/js/shared.js';

export function mount(ctx) {
  const el = screen(ctx, 'Live');
  el.classList.add('overlay');
  return { onThemeEnter() {}, onThemeExit() {} };
}
