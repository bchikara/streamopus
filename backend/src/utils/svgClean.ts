import * as cheerio from 'cheerio';
import type { AnyNode, Element } from 'domhandler';

/**
 * Re-serialises an SVG from an imported show pack with only drawing left
 * (docs/THEME_PACKS.md 3.3): an allow-list of SVG elements, no scripts, no
 * foreignObject, no event attributes, no links or references outside the
 * file, no DOCTYPE or entities (billion laughs), no external url() in styles.
 * Pure (checked by utils/__checks__/pack-files.check.ts). Null when the file
 * is not an SVG we can read.
 */

const ELEMENTS = new Set([
  'svg', 'g', 'defs', 'symbol', 'use', 'title', 'desc', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'textpath', 'lineargradient', 'radialgradient', 'stop', 'pattern', 'clippath', 'mask', 'marker', 'image', 'style',
  'filter', 'feblend', 'fecolormatrix', 'fecomponenttransfer', 'fecomposite', 'feconvolvematrix', 'fediffuselighting', 'fedisplacementmap',
  'fedistantlight', 'fedropshadow', 'feflood', 'fefunca', 'fefuncb', 'fefuncg', 'fefuncr', 'fegaussianblur', 'feimage', 'femerge',
  'femergenode', 'femorphology', 'feoffset', 'fepointlight', 'fespecularlighting', 'fespotlight', 'fetile', 'feturbulence',
]);

/** A local reference (#id) or an inline raster picture; nothing that leaves the file. */
const SAFE_HREF = /^(#[\w.-]+|data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]+)$/i;
/** url(...) that is not a local #id. */
const OUTSIDE_URL = /url\(\s*(?!['"]?#)[^)]*\)/gi;

function cleanStyle(v: string): string {
  return v.replace(/@import[^;]*;?/gi, '').replace(/expression\s*\(/gi, '').replace(OUTSIDE_URL, 'none');
}

function cleanAttrs(el: Element): void {
  for (const name of Object.keys(el.attribs)) {
    const lower = name.toLowerCase();
    const value = el.attribs[name] ?? '';
    if (lower.startsWith('on') || !/^[a-z][\w:.-]*$/i.test(name)) { delete el.attribs[name]; continue; }
    if (lower === 'href' || lower === 'xlink:href' || lower === 'src') {
      if (!SAFE_HREF.test(value.trim())) delete el.attribs[name];
      continue;
    }
    if (lower === 'style') { el.attribs[name] = cleanStyle(value); continue; }
    if (/^(xmlns(:\w+)?)$/.test(lower)) continue;
    // Presentation attributes (fill="url(#g)", filter, mask...) may only point inside the file.
    if (/url\(/i.test(value)) el.attribs[name] = value.replace(OUTSIDE_URL, 'none');
    if (/javascript:|data:text|vbscript:/i.test(value)) delete el.attribs[name];
  }
}

function walk(nodes: AnyNode[], $: cheerio.CheerioAPI): void {
  for (const node of [...nodes]) {
    if (node.type === 'comment' || node.type === 'directive' || node.type === 'cdata') { $(node).remove(); continue; }
    if (node.type === 'text') continue;
    if (node.type !== 'tag' && node.type !== 'script' && node.type !== 'style') { $(node).remove(); continue; }
    const el = node as Element;
    const tag = el.name.toLowerCase().replace(/^svg:/, '');
    if (!ELEMENTS.has(tag)) { $(el).remove(); continue; }
    cleanAttrs(el);
    if (tag === 'style') { $(el).text(cleanStyle($(el).text())); continue; }
    walk(el.children, $);
  }
}

export function cleanSvg(text: string): string | null {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) return null;
  let $: cheerio.CheerioAPI;
  try { $ = cheerio.load(text, { xml: { xmlMode: true, decodeEntities: true } }); } catch { return null; }
  const roots = $.root().children().toArray();
  const svg = roots.find((n) => n.type === 'tag' && (n as Element).name.toLowerCase() === 'svg');
  if (!svg) return null;
  // Anything beside the one svg root (a second root, a processing instruction) goes.
  for (const n of $.root().contents().toArray()) if (n !== svg) $(n).remove();
  walk([svg], $);
  return $.xml();
}
