// Shared by every screen of the synthetic e2e theme. Loaded by an absolute /themes/<id>/ import,
// which the importer rewrites to a relative one (backend utils/packManifest.ts rewriteSelfImports).
// Inline colours too, so the words show even before css/theme.css applies.
import { h, esc } from '/core/runtime/core.js';

export function screen(ctx, label) {
  const el = h(`<div class="nr-screen" data-slot="${esc(ctx.slot)}" style="position:absolute;inset:0;display:grid;place-items:center;color:#f4f0ff;font:64px sans-serif"><span>${esc(label)}</span></div>`);
  ctx.stage.appendChild(el);
  return el;
}
