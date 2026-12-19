import { screen } from '/themes/e2e-night-run/js/shared.js';

export function mount(ctx) {
  screen(ctx, 'Back in a moment');
  return { onThemeEnter() {}, onThemeExit() {} };
}
