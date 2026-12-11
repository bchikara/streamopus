/**
 * The custom HTML/CSS widget (overlay-custom-html) on the pack origin,
 * docs/THEME_PACKS.md 5.2 applied to code the creator typed in the scene
 * editor. Pure, pinned by utils/__checks__/custom-widget.check.ts.
 *
 * Same two frames as an imported pack, both `sandbox="allow-scripts"` on
 * PACK_CONTENT_ORIGIN (opaque origin: no cookies, storage or parent DOM):
 * - the host `/ch`: Cue's host script (pack-runtime/core/host/host.js), the
 *   same relay, flood limit and main-thread heartbeat as packs; it may frame
 *   only `/cw`;
 * - the widget `/cw`: a fixed page whose one inline script waits for the
 *   creator's HTML from the host (bridge message `html`), then puts it in the
 *   page and runs its inline scripts. No network (`connect-src 'none'`), no
 *   outside scripts, styles, images or fonts (inline and data: only), no
 *   frames, workers, forms or base. Nothing here carries a token or an id:
 *   the page is the same for everyone, and the HTML is the layer's own text.
 */

const LOCKED = "connect-src 'none'; worker-src 'none'; object-src 'none'; manifest-src 'none'; form-action 'none'; base-uri 'none'";

/**
 * CSP of the widget page: inline code only, data: assets only, no network.
 * No frame-ancestors: its only parent, the host page, has an opaque origin,
 * which no source expression matches (the pack scene page is the same).
 */
export const CUSTOM_WIDGET_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "frame-src 'none'", "child-src 'none'",
  LOCKED,
  'sandbox allow-scripts',
].join('; ');

/** CSP of the widget's host page: Cue's host script only; it frames only the widget page. */
export function customHostCsp(origin: string, ancestors: string[]): string {
  return [
    "default-src 'none'",
    `script-src ${origin}/core/host/`,
    "style-src 'unsafe-inline'",
    `frame-src ${origin}/cw`,
    LOCKED,
    `frame-ancestors ${ancestors.length ? ancestors.join(' ') : "'none'"}`,
    'sandbox allow-scripts',
  ].join('; ');
}

/** The host page: the widget frame (filling the box, not scaled to 1080p like a pack) and Cue's relay script. */
export function customHostHtml(): string {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Widget</title>'
    + '<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}iframe{border:0;width:100%;height:100%;position:absolute;inset:0;background:transparent}</style>'
    + '</head><body><iframe id="pack" data-fill="1" title="Custom widget" sandbox="allow-scripts" allow="" referrerpolicy="no-referrer" scrolling="no" src="/cw"></iframe>'
    + '<script src="/core/host/host.js"></script></body></html>';
}

/**
 * Waits for one `html` message from the host (its parent), then fills the
 * page with it. Scripts put in with innerHTML do not run, so each is replaced
 * by a fresh element with the same text and attributes; the CSP still decides
 * what may run (inline only). `ready` tells the app the page is listening.
 */
const BOOT = "(function(){var done=false;addEventListener('message',function(e){if(done||e.source!==parent)return;var d=e.data;"
  + "if(!d||d.cue!==1||d.t!=='html'||typeof d.html!=='string')return;done=true;var doc=new DOMParser().parseFromString(d.html,'text/html');"
  + "document.head.innerHTML='<style>html,body{margin:0;overflow:hidden;background:transparent}</style>'+doc.head.innerHTML;"
  + "for(var i=0;i<doc.body.attributes.length;i++)document.body.setAttribute(doc.body.attributes[i].name,doc.body.attributes[i].value);"
  + "document.body.innerHTML=doc.body.innerHTML;Array.prototype.forEach.call(document.querySelectorAll('script'),function(old){var s=document.createElement('script');"
  + "for(var j=0;j<old.attributes.length;j++)s.setAttribute(old.attributes[j].name,old.attributes[j].value);s.text=old.text;old.parentNode.replaceChild(s,old);});"
  + "parent.postMessage({cue:1,t:'ready'},'*');});parent.postMessage({cue:1,t:'ready'},'*');})();";

/** The widget page: empty until the host sends the creator's HTML. */
export function customWidgetHtml(): string {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Widget</title>'
    + '<style>html,body{margin:0;overflow:hidden;background:transparent}</style>'
    + `<script>${BOOT}</script></head><body></body></html>`;
}

/** Longest HTML a custom widget may hold (backend utils/sceneSchema.ts caps the prop at the same). */
export const CUSTOM_HTML_MAX = 20000;
