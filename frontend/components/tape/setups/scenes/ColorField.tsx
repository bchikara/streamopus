'use client';

import { createContext, useContext } from 'react';
import { COLOR_TOKENS, DEFAULT_BRAND, TOKEN_LABEL, brandColor, type Brand } from '@/lib/stage/brand';
import { LABEL } from './SourceFields';

/**
 * A colour that can follow the brand. Canva's brand-kit pattern: the brand's
 * colours sit first as swatches, a custom colour after. Picking a swatch
 * stores a token (`@accent`), so the layer recolours when the brand changes;
 * the custom picker stores a fixed colour. `alpha` keeps a background
 * see-through (`@surface:cc`, `#123456cc`).
 */

export const BrandContext = createContext<Brand>(DEFAULT_BRAND);
export const useBrand = () => useContext(BrandContext);

export function ColorField({ label, value, onChange, alpha = '' }: { label: string; value: string; onChange: (v: string) => void; alpha?: string }) {
  const brand = useBrand();
  const token = /^@([a-z]+)/.exec(value)?.[1];
  const hex = brandColor(value, brand).slice(0, 7);
  return (
    <div className={LABEL}>
      {label}{token && <span className="ml-1 text-black">· Brand {TOKEN_LABEL[token as keyof typeof TOKEN_LABEL]?.toLowerCase()}</span>}
      <div className="mt-0.5 flex items-center gap-1">
        {COLOR_TOKENS.map((t) => (
          <button key={t} type="button" aria-label={`Brand ${TOKEN_LABEL[t].toLowerCase()}`} aria-pressed={token === t} title={`Brand ${TOKEN_LABEL[t].toLowerCase()}: follows the brand kit`}
            onClick={() => onChange(alpha ? `@${t}:${alpha}` : `@${t}`)}
            className={`h-6 w-6 shrink-0 rounded-full border ${token === t ? 'border-black ring-2 ring-black ring-offset-1' : 'border-[#D5D8DC]'} focus-visible:outline focus-visible:outline-2 focus-visible:outline-black`}
            style={{ background: brand.colors[t] }} />
        ))}
        <input type="color" aria-label={`${label}: custom colour`} title="Custom colour (does not follow the brand)" value={hex}
          onChange={(e) => onChange(`${e.target.value}${alpha}`)} className="ml-1 h-7 min-w-0 flex-1 rounded-[8px]" />
      </div>
    </div>
  );
}
