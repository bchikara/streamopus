import type { Filter, Layer } from '@/lib/stage/scene';

/**
 * A source's filters as plain CSS and one SVG colour matrix, so they look the
 * same in the editor, the studio preview and the stream (OBS filters,
 * docs/setups/06). Chroma key turns pixels where green (or blue) beats the
 * other channels transparent; strength sets how hard.
 */

const on = (l: Layer) => (l.filters ?? []).filter((f) => f.on);

/** Alpha row of the colour matrix: alpha = 1 + k * (others / 2 - key). */
function chromaRow(f: Extract<Filter, { type: 'chroma' }>): string {
  const k = f.strength;
  return f.key === 'green' ? `${k / 2} ${-k} ${k / 2} 0 1` : `${k / 2} ${k / 2} ${-k} 0 1`;
}

export function ChromaDefs({ layer }: { layer: Layer }) {
  const f = on(layer).find((x): x is Extract<Filter, { type: 'chroma' }> => x.type === 'chroma');
  if (!f) return null;
  return (
    <svg width="0" height="0" className="absolute" aria-hidden>
      <filter id={`ck-${layer.id}`} colorInterpolationFilters="sRGB">
        <feColorMatrix type="matrix" values={`1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  ${chromaRow(f)}`} />
      </filter>
    </svg>
  );
}

/** CSS for the layer's frame (shadow, mask) and for its content (colour, blur, key). */
export function filterStyles(l: Layer): { frame: React.CSSProperties; content: React.CSSProperties } {
  const content: string[] = [], frame: string[] = [];
  const out: { frame: React.CSSProperties; content: React.CSSProperties } = { frame: {}, content: {} };
  for (const f of on(l)) {
    if (f.type === 'chroma') content.push(`url(#ck-${l.id})`);
    if (f.type === 'color') content.push(`brightness(${1 + f.brightness}) contrast(${1 + f.contrast}) saturate(${1 + f.saturation}) hue-rotate(${f.hue}deg)`);
    if (f.type === 'blur') content.push(`blur(${f.amount / 19.2}cqw)`);
    if (f.type === 'shadow') frame.push(`drop-shadow(0 ${f.size / 76.8}cqw ${f.size / 19.2}cqw ${f.color})`);
    if (f.type === 'mask') out.frame.clipPath = f.shape === 'circle' ? 'circle(closest-side)' : 'inset(0 round 12%)';
  }
  if (content.length) out.content.filter = content.join(' ');
  if (frame.length) out.frame.filter = frame.join(' ');
  return out;
}
