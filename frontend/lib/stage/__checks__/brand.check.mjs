// Run: node lib/stage/__checks__/brand.check.mjs  (bundles lib/stage/brand.ts with esbuild first)
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const out = path.join(root, 'node_modules', '.cue-check', 'brand.mjs');
execSync(`npx --no-install esbuild lib/stage/brand.ts --bundle --platform=node --format=esm --outfile="${out}" --log-level=error`, { cwd: root });
const { BRAND_FONTS_CSS, DEFAULT_BRAND, FONTS, NOTO_FONTS_CSS, brandColor, brandFont, brandLayer } = await import(out);
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const brand = { ...DEFAULT_BRAND, colors: { ...DEFAULT_BRAND.colors, accent: '#FF6600', background: '#0A0A0A' }, fonts: { heading: 'Bebas Neue', body: 'Manrope' }, logo: '/api/setups/assets/logo.png' };
t('a token takes the brand colour', brandColor('@accent', brand) === '#FF6600');
t('a token keeps its alpha suffix', brandColor('@accent:ee', brand) === '#FF6600ee');
t('a fixed colour is left alone', brandColor('#123456', brand) === '#123456');
t('heading and body fonts resolve', brandFont('@heading', brand).startsWith("'Bebas Neue'") && brandFont('', brand).startsWith("'Manrope'") && brandFont('Oswald', brand).startsWith("'Oswald'"));
const L = { id: 'l', type: 'text', name: 't', x: 0, y: 0, w: 10, h: 10, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props: { color: '@text', background: '@accent:cc', font: '@heading', text: '@handle' } };
const r = brandLayer(L, brand);
t('every colour token in a layer resolves; font and plain text are kept', r.props.color === '#FFFFFF' && r.props.background === '#FF6600cc' && r.props.font === '@heading' && r.props.text === '@handle', JSON.stringify(r.props));
t('a layer without tokens is returned as is', brandLayer({ ...L, props: { color: '#fff' } }, brand).props.color === '#fff');
t('@logo becomes the brand logo', brandLayer({ ...L, type: 'image', props: { src: '@logo' } }, brand).props.src === brand.logo);
// The fonts are Cue's own files (public/fonts): every family offered has faces there, at the weights
// text layers use, and every file a stylesheet names exists and is local.
const sheet = (href) => fs.readFileSync(path.join(root, 'public', href), 'utf8');
const facesOf = (css) => {
  const faces = [];
  for (const m of css.matchAll(/@font-face \{([^}]*)\}/g)) {
    faces.push({ family: /font-family: '([^']+)'/.exec(m[1])?.[1], weight: /font-weight: (\d+)/.exec(m[1])?.[1], src: /url\(([^)]+)\)/.exec(m[1])?.[1] });
  }
  return faces;
};
const brandFaces = facesOf(sheet(BRAND_FONTS_CSS));
const notoFaces = facesOf(sheet(NOTO_FONTS_CSS));
const missing = FONTS.filter((f) => !brandFaces.some((x) => x.family === f && x.weight === '400'));
t('every brand font has a regular face in the self-hosted stylesheet', missing.length === 0, missing.join(', '));
const wide = FONTS.filter((f) => !['Bebas Neue', 'DM Serif Display'].includes(f));
const noBold = wide.filter((f) => !brandFaces.some((x) => x.family === f && x.weight === '700'));
t('families with a bold have it', noBold.length === 0, noBold.join(', '));
t('Noto Devanagari and JP have 400, 700 and 900', ['Noto Sans Devanagari', 'Noto Sans JP'].every((f) => ['400', '700', '900'].every((w) => notoFaces.some((x) => x.family === f && x.weight === w))));
const all = [...brandFaces, ...notoFaces];
const remote = all.filter((x) => !x.src?.startsWith('/fonts/'));
t('no face loads from another host', remote.length === 0, remote.map((x) => x.src).slice(0, 3).join(' '));
const absent = all.filter((x) => x.src?.startsWith('/fonts/') && !fs.existsSync(path.join(root, 'public', x.src)));
t('every font file a stylesheet names is in public/fonts', absent.length === 0, absent.map((x) => x.src).slice(0, 3).join(' '));
// A build must not need Google: no next/font/google and no Google Fonts address in the source.
const google = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'public', '__checks__'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(tsx?|css|m?js)$/.test(e.name) && /next\/font\/google|fonts\.(googleapis|gstatic)\.com/.test(fs.readFileSync(p, 'utf8'))) google.push(path.relative(root, p));
  }
};
['app', 'components', 'lib', 'contexts', 'hooks'].forEach((d) => fs.existsSync(path.join(root, d)) && walk(path.join(root, d)));
t('no font is loaded from Google (next/font/google or fonts.googleapis.com)', google.length === 0, google.join(', '));
process.exit(fail ? 1 : 0);
