import { screen } from '/themes/e2e-night-run/js/shared.js';

export function mount(ctx) {
  screen(ctx, 'Starting soon');
  return { onThemeEnter() {}, onThemeExit() {} };
}
