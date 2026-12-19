'use client';

import type { CSSProperties } from 'react';
import { brandFont, type Brand, type NameTagStyle } from '@/lib/stage/brand';
import type { Layer } from '@/lib/stage/scene';
import { formatOfCanvas, lookOf, titleSafe } from '@/lib/edit/titles';

/**
 * The video editor's title templates (lib/edit/titles.ts), drawn by the
 * stage renderer, so the editor preview and the export (app/export-layer)
 * draw the same picture. Colours arrive resolved from brand tokens
 * (LayerStage's brandLayer); fonts and the logo come from the brand kit.
 *
 * Sizes are container units of the title's own box: a lower third or quote
 * scales its text with its box (resize it and the words follow, nothing
 * spills), and a card's text is sized from the canvas's shorter side and laid
 * out inside the title-safe area of that canvas (9:16 keeps clear of the
 * phone app's buttons). Looks are deliberately few and calm: Riverside's
 * name-and-title templates and broadcast lower thirds, not a style library.
 */

const clampLines = (n: number): CSSProperties => ({ display: '-webkit-box', WebkitLineClamp: n, WebkitBoxOrient: 'vertical', overflow: 'hidden' });
const oneLine: CSSProperties = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };

interface Look { p: Layer['props']; brand: Brand; k: number; heading: string; body: string }

function LowerThird({ p, brand, k, heading, body }: Look) {
  const style: NameTagStyle = p.style && p.style !== 'brand' ? (String(p.style) as NameTagStyle) : brand.nameTag;
  const color = String(p.color), accent = String(p.accent), bg = String(p.background);
  const name = (extra: CSSProperties = {}) => <span style={{ ...oneLine, fontFamily: heading, fontWeight: 800, fontSize: `${34 * k}cqh`, lineHeight: 1.1, color, ...extra }}>{String(p.title)}</span>;
  const role = (extra: CSSProperties = {}) => (p.subtitle ? <span style={{ ...oneLine, fontFamily: body, fontWeight: 500, fontSize: `${21 * k}cqh`, lineHeight: 1.2, color, opacity: 0.85, ...extra }}>{String(p.subtitle)}</span> : null);
  if (style === 'pill') return (
    <div className="flex h-full w-full flex-col items-start justify-center" style={{ gap: '4cqh' }}>
      {name({ background: accent, color: bg.slice(0, 7), borderRadius: '99cqh', padding: '3cqh 10cqh', fontSize: `${30 * k}cqh`, maxWidth: '100%' })}
      {role({ background: bg, borderRadius: '99cqh', padding: '2.5cqh 10cqh', opacity: 1, maxWidth: '100%' })}
    </div>
  );
  if (style === 'minimal') return (
    <div className="flex h-full w-full flex-col justify-center" style={{ padding: '0 4cqh', textShadow: '0 0.6cqh 2.4cqh rgba(0,0,0,0.6)' }}>
      {name({ fontSize: `${38 * k}cqh` })}
      <span style={{ width: '20cqh', height: '3.5cqh', background: accent, margin: '5cqh 0 3cqh', borderRadius: '2cqh' }} />
      {role()}
    </div>
  );
  return (
    <div className="flex h-full w-full items-stretch" style={{ background: bg, borderRadius: style === 'box' ? 0 : '6cqh', overflow: 'hidden', borderTop: style === 'box' ? `5cqh solid ${accent}` : undefined }}>
      {style === 'bar' && <span className="shrink-0" style={{ width: '5cqh', background: accent }} />}
      <div className="flex min-w-0 flex-1 flex-col justify-center" style={{ padding: '0 9cqh', gap: '2cqh' }}>{name()}{role()}</div>
    </div>
  );
}

function Quote({ p, k, heading, body }: Look) {
  return (
    <div className="flex h-full w-full flex-col justify-center" style={{ background: String(p.background), borderRadius: '5cqh', padding: '7cqh 9cqh', gap: '4cqh' }}>
      <span aria-hidden style={{ fontFamily: heading, fontSize: '40cqh', lineHeight: 0.5, height: '14cqh', color: String(p.accent), fontWeight: 800 }}>“</span>
      <span style={{ ...clampLines(4), fontFamily: heading, fontWeight: 700, fontSize: `${13 * k}cqh`, lineHeight: 1.2, color: String(p.color) }}>{String(p.title)}</span>
      {p.subtitle && <span style={{ ...oneLine, fontFamily: body, fontSize: `${9 * k}cqh`, color: String(p.accent), fontWeight: 600 }}>{String(p.subtitle)}</span>}
    </div>
  );
}

function Card({ p, brand, k, heading, body, safe, logo }: Look & { safe: { top: number; bottom: number; side: number }; logo: string }) {
  const look = lookOf({ props: p });
  const color = String(p.color), accent = String(p.accent);
  const centred = look !== 'chapter';
  const bar = <span style={{ width: '10cqmin', height: '0.9cqmin', background: accent, borderRadius: '1cqmin' }} />;
  return (
    <div className="h-full w-full" style={{ background: String(p.background), color }}>
      <div className={`absolute flex flex-col justify-center ${centred ? 'items-center text-center' : 'items-start text-left'}`} style={{ top: `${safe.top}%`, bottom: `${safe.bottom}%`, left: `${safe.side}%`, right: `${safe.side}%`, gap: '2.6cqmin' }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- the renderer draws the brand's exact file, also in the export */}
        {logo && p.logo && <img src={logo} alt="" style={{ height: look === 'end' ? '10cqmin' : '12cqmin', maxWidth: '40%', objectFit: 'contain' }} />}
        {look === 'chapter' && p.text && <span style={{ ...oneLine, maxWidth: '100%', fontFamily: body, fontWeight: 700, fontSize: `${3 * k}cqmin`, letterSpacing: '0.14em', textTransform: 'uppercase', color: accent }}>{String(p.text)}</span>}
        <span style={{ ...clampLines(3), fontFamily: heading, fontWeight: 800, fontSize: `${(look === 'opening' ? 8.5 : look === 'chapter' ? 8 : 7.5) * k}cqmin`, lineHeight: 1.12, paddingBottom: '0.06em', maxWidth: '100%' }}>{String(p.title)}</span>
        {look !== 'end' && bar}
        {p.subtitle && (look === 'end'
          ? <span style={{ ...oneLine, maxWidth: '100%', fontFamily: body, fontWeight: 700, fontSize: `${3.4 * k}cqmin`, background: accent, color: String(brand.colors.background), borderRadius: '99cqmin', padding: '1.2cqmin 3.2cqmin' }}>{String(p.subtitle)}</span>
          : <span style={{ ...clampLines(2), fontFamily: body, fontWeight: 600, fontSize: `${3.6 * k}cqmin`, color: accent }}>{String(p.subtitle)}</span>)}
        {look === 'end' && p.text && <span style={{ ...clampLines(3), fontFamily: body, fontSize: `${3 * k}cqmin`, whiteSpace: 'pre-line', opacity: 0.85 }}>{String(p.text)}</span>}
      </div>
    </div>
  );
}

/** One title template. `canvas`: the stage's size in px, for the safe area of a card. */
export function TitleView({ layer, brand, canvas, asset }: { layer: Layer; brand: Brand; canvas: { w: number; h: number }; asset: (src: string) => string }) {
  const p = layer.props;
  const look = lookOf(layer);
  const format = formatOfCanvas(canvas);
  const k = Math.max(0.5, Math.min(2, Number(p.size) || 1));
  // A card's text is sized from the canvas's shorter side; on 9:16 that is the narrow width, read on a phone held close, so a little larger.
  const props: Look = { p, brand, k: format === 'portrait' && look !== 'lower' && look !== 'quote' ? k * 1.2 : k, heading: brandFont(p.font || '@heading', brand), body: brandFont('@body', brand) };
  return (
    <div data-title={look} className="relative h-full w-full overflow-hidden" style={{ containerType: 'size' }}>
      {look === 'lower' ? <LowerThird {...props} />
        : look === 'quote' ? <Quote {...props} />
          : <Card {...props} safe={titleSafe(format)} logo={brand.logo ? asset(brand.logo) : ''} />}
    </div>
  );
}
