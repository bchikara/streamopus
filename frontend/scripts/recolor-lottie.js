/**
 * Recolor a Lottie's blue/purple palette into the Cue lime/warm-graphite
 * family, preserving each color's lightness so shading/depth survives.
 *
 *   node scripts/recolor-lottie.js public/animations/chat.json public/animations/chat-lime.json
 *
 * Strategy: convert each fill/stroke color to HSL, force the hue toward lime
 * (~74°) for anything that isn't near-white or near-black, scale saturation,
 * and keep lightness. Whites/darks pass through (they read as highlights/ink).
 */
const fs = require('fs');

const LIME_HUE = 74;      // Cue lime hue in HSL
const SAT_SCALE = 0.95;

function rgbToHsl(r, g, b) {
  r /= 1; g /= 1; b /= 1; // already 0..1
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0; const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return [h * 360, s, l];
}
function hslToRgb(h, s, l) {
  h /= 360;
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue2rgb(p, q, h + 1 / 3), hue2rgb(p, q, h), hue2rgb(p, q, h - 1 / 3)];
}

function remap([r, g, b, a]) {
  const [, s, l] = rgbToHsl(r, g, b);
  // Pass through near-white (highlights) and near-black (ink/outlines).
  if (l > 0.92 || l < 0.12 || s < 0.08) return [r, g, b, a];
  const [nr, ng, nb] = hslToRgb(LIME_HUE, Math.min(1, s * SAT_SCALE), l);
  return [nr, ng, nb, a ?? 1];
}

function walk(o) {
  if (Array.isArray(o)) { o.forEach(walk); return; }
  if (o && typeof o === 'object') {
    for (const key in o) {
      const v = o[key];
      if (key === 'c' && v && Array.isArray(v.k) && v.k.length >= 3 && v.k.every((n) => typeof n === 'number')) {
        v.k = remap(v.k);
      }
      walk(v);
    }
  }
}

const [, , inPath, outPath] = process.argv;
if (!inPath || !outPath) { console.error('usage: recolor-lottie.js <in> <out>'); process.exit(1); }
const data = JSON.parse(fs.readFileSync(inPath, 'utf8'));
walk(data.layers);
fs.writeFileSync(outPath, JSON.stringify(data));
console.log(`recolored ${inPath} → ${outPath}`);
