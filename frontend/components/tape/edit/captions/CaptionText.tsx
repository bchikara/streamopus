'use client';

import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { brandColor, brandFont, type Brand } from '@/lib/stage/brand';
import {
  BOX_PAD_X, BOX_PAD_Y, LINE_HEIGHT, SHADOW, cueScale, fontCqw, safeWidth, wordStates, yOf,
  type CaptionFormat, type CaptionLook,
} from '@/lib/edit/captionLook';
import type { Cue } from '@/lib/edit/captions';
import { lineDirection } from '@/lib/languages/catalog';

/**
 * One cue drawn on a canvas (the element around it must be a size
 * container, `container-type: inline-size`, so cqw is a share of the
 * canvas width, as in the preview and the export). Every rule here is
 * written down in lib/edit/captionLook.ts so the exporter draws the same:
 * size from the short side, safe width, place and y, outline as a stroke
 * under the fill, box per line, word states per animation, and the fit
 * rule (the cue shrinks until its widest line fits).
 */

/** Fallbacks for scripts the brand fonts lack (Hindi, Japanese...), loaded only when a cue needs them. */
export const SCRIPT_FALLBACK = "'Noto Sans', 'Noto Sans Devanagari', 'Noto Sans JP', system-ui, sans-serif";
/** The active-word pill ('box') reaches this far past the word, em. */
export const PILL_PAD_X = 0.12;

const ANCHOR: Record<CaptionLook['place'], string> = { top: '0%', middle: '-50%', bottom: '-100%' };
/** Lines sit at their alignment even when wider than the block, so the fit scale (about the same edge) brings them inside. */
const JUSTIFY: Record<CaptionLook['align'], string> = { left: 'flex-start', center: 'center', right: 'flex-end' };
const ORIGIN: Record<CaptionLook['align'], string> = { left: 'left', center: 'center', right: 'right' };

function wordStyle(look: CaptionLook, brand: Brand, s: ReturnType<typeof wordStates>[number]): CSSProperties {
  const color = brandColor(look.color, brand);
  const hi = brandColor(look.highlight, brand);
  if (look.animation === 'karaoke') return { color: s.fill >= 1 ? hi : color, position: s.fill > 0 && s.fill < 1 ? 'relative' : undefined };
  if (look.animation === 'box' && s.active) {
    return { color: brandColor(look.activeText, brand), backgroundColor: hi, borderRadius: `${look.radius}em`, padding: `0 ${PILL_PAD_X}em`, margin: `0 -${PILL_PAD_X}em`, WebkitTextStroke: '0', textShadow: 'none' };
  }
  return { color: s.active && look.animation !== 'reveal' ? hi : color, opacity: s.alpha };
}

export function CaptionText({ cue, look, format, t, brand, testId }: { cue: Cue; look: CaptionLook; format: CaptionFormat; t: number; brand: Brand; testId?: string }) {
  const block = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  // The fit rule: shrink the whole cue until its widest line fits the safe width. The lines are
  // watched, so a font arriving late (or the canvas changing size) measures again.
  useLayoutEffect(() => {
    const el = block.current;
    if (!el) return;
    const lines = Array.from(el.querySelectorAll<HTMLElement>('[data-caption-line] > span'));
    const measure = () => {
      const room = el.clientWidth;
      const widest = lines.reduce((m, l) => Math.max(m, l.offsetWidth), 0);
      setFit(widest > room && widest > 0 ? room / widest : 1);
    };
    measure();
    const ro = new ResizeObserver(measure);
    lines.forEach((l) => ro.observe(l));
    ro.observe(el);
    return () => ro.disconnect();
  }, [cue, look, format]);

  const stroke = look.stroke > 0 ? { WebkitTextStroke: `${(look.stroke * 2).toFixed(3)}em ${brandColor(look.outline, brand)}`, paintOrder: 'stroke fill' } : {};
  const shadow = look.shadow ? { textShadow: `0 ${SHADOW.y}em ${SHADOW.blur}em ${SHADOW.color}` } : {};
  const box = look.box ? brandColor(look.box, brand) : '';
  const scale = fit * cueScale(cue.start, t, look.animation);
  const words = cue.lines.flatMap((l) => l.words);
  const states = wordStates(words, t, look.animation);
  let n = 0;
  return (
    <div data-testid={testId} data-cue={cue.id} className="absolute" style={{ left: '50%', top: `${yOf(look, format)}%`, width: `${safeWidth(format) * 100}%`, transform: `translate(-50%, ${ANCHOR[look.place]})` }}>
      <div ref={block} style={{
        fontFamily: `${brandFont(look.font, brand).replace(/, Inter, system-ui, sans-serif$/, '')}, Inter, ${SCRIPT_FALLBACK}`,
        fontWeight: look.weight, fontSize: `${fontCqw(look, format)}cqw`, lineHeight: LINE_HEIGHT, textAlign: look.align,
        transform: scale !== 1 ? `scale(${scale})` : undefined, transformOrigin: `${ORIGIN[look.align]} center`, ...stroke, ...shadow,
      }}>
        {cue.lines.map((line, li) => {
          // Arabic, Hebrew...: the line is laid out right to left (its first letter decides, as in the
          // caption files and the clip burn), so words and the full stop land where a reader expects.
          const rtl = lineDirection(line.words.map((w) => w.text).join(' ')) === 'rtl';
          return (
          <div key={li} data-caption-line="" dir={rtl ? 'rtl' : undefined} style={{ whiteSpace: 'pre', display: 'flex', justifyContent: JUSTIFY[look.align], direction: rtl ? 'rtl' : undefined }}>
            <span style={{ display: 'inline-block', backgroundColor: box || undefined, borderRadius: box ? `${look.radius}em` : undefined, padding: box ? `${BOX_PAD_Y}em ${BOX_PAD_X}em` : undefined, WebkitBoxDecorationBreak: 'clone', boxDecorationBreak: 'clone' }}>
              {line.words.map((w) => {
                const s = states[n++];
                const filling = look.animation === 'karaoke' && s.fill > 0 && s.fill < 1;
                return (
                  <span key={w.index}>{w.gap}<span data-word={w.index} data-active={s.active || undefined} style={wordStyle(look, brand, s)}>{w.text}
                    {/* Karaoke: the highlight colour over the word, cut off at the fill point. */}
                    {filling && <span aria-hidden style={{ position: 'absolute', inset: 0, color: brandColor(look.highlight, brand), textShadow: 'none', clipPath: rtl ? `inset(0 0 0 ${(100 - s.fill * 100).toFixed(1)}%)` : `inset(0 ${(100 - s.fill * 100).toFixed(1)}% 0 0)` }}>{w.text}</span>}
                  </span></span>
                );
              })}
            </span>
          </div>
          );
        })}
      </div>
    </div>
  );
}
