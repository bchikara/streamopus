'use client';

import { AudioLines } from 'lucide-react';
import { brandColor, brandFont, type Brand } from '@/lib/stage/brand';
import { canvasOf } from '@/lib/edit/layout';
import type { EditFormat } from '@/lib/edit/doc';
import { resolveLook } from '@/lib/edit/captionLook';
import { titleStyle, type TemplateLook } from '@/lib/edit/templates';
import { buildTitle, refitTitle } from '@/lib/edit/titles';
import { OverlayLayer } from '../overlays/OverlayStage';

/**
 * A live picture of a template in the person's brand kit: its canvas, its name title (or opening
 * title) and a line of its captions, drawn with the same components the editor and export use.
 * Pattern: iMovie's and Canva's template browsers show each look as a live thumbnail, not a name;
 * here it is drawn in the person's own brand so a built-in already looks like their show.
 */

const SAMPLE = { title: 'Ana Ruiz', subtitle: 'Host' };

function CaptionLine({ look, brand }: { look: TemplateLook; brand: Brand }) {
  if (!look.captions?.on) return null;
  const c = resolveLook(look.captions);
  const words = c.case === 'upper' ? 'YOUR WORDS HERE' : 'Your words here';
  return (
    <span className="absolute inset-x-0 bottom-[9%] flex justify-center" aria-hidden>
      <span style={{ fontFamily: brandFont(c.font, brand), fontWeight: c.weight, color: brandColor(c.color, brand), background: c.box ? brandColor(c.box, brand) : 'transparent', fontSize: '7cqw', padding: '0 0.3em', borderRadius: '0.2em', textShadow: c.shadow ? '0 1px 3px #000a' : undefined }}>
        {words.split(' ').map((w, i) => <span key={w} style={i === 1 && c.animation !== 'none' ? { color: c.animation === 'box' ? brandColor(c.activeText, brand) : brandColor(c.highlight, brand), background: c.animation === 'box' ? brandColor(c.highlight, brand) : undefined, borderRadius: '0.15em' } : undefined}>{w}{i < 2 ? ' ' : ''}</span>)}
      </span>
    </span>
  );
}

export function TemplateThumb({ look, brand, fallback }: { look: TemplateLook; brand: Brand; fallback: EditFormat }) {
  const format = look.canvas ?? fallback;
  const canvas = canvasOf(format);
  const t = look.titles?.find((x) => x.look === 'lower') ?? look.titles?.find((x) => x.look === 'opening');
  if (!look.canvas && !t && !look.captions?.on) {
    return <div className="grid aspect-video w-full place-items-center rounded-[10px] bg-[#3A3D42] text-[#C7F000]" aria-hidden><AudioLines size={28} /></div>;
  }
  let layer = t ? buildTitle(t.look, format, t.look === 'lower' ? SAMPLE : { title: 'Episode title', subtitle: 'Your show' }) : null;
  if (layer && t) {
    layer = { ...layer, props: { ...layer.props, ...titleStyle(t) } };
    if (t.box) layer = refitTitle({ ...layer, x: t.box.x, y: t.box.y, w: t.box.w, h: t.box.h }, t.box.on, format);
  }
  return (
    <div className="relative mx-auto overflow-hidden rounded-[10px] bg-[#3A3D42]" style={{ aspectRatio: `${canvas.w} / ${canvas.h}`, width: format === 'portrait' ? '46%' : format === 'square' ? '68%' : '100%', containerType: 'inline-size' }} aria-hidden>
      <div className="absolute inset-x-[30%] bottom-0 top-[22%] rounded-t-full bg-[#55595F]" />
      {layer && <OverlayLayer layer={layer} tenths={0} brand={brand} scenes={[]} format={format} mode="live" />}
      <CaptionLine look={look} brand={brand} />
    </div>
  );
}
