'use client';

import type { Brand } from '@/lib/stage/brand';
import { PLATFORM_LABEL, SOCIAL_PLATFORMS, handleList, type HandleItem, type SocialPlatform } from '@/lib/stage/handles';
import type { Layer } from '@/lib/stage/scene';
import { useCarouselFrame } from './Carousel';
import { SocialGlyph } from './SocialGlyph';

/**
 * The Social handles widget (StreamYard's and Streamlabs' "follow me" bars):
 * the host's handles from the brand kit, one at a time on a timer or all in a
 * row. Cycling follows the clock (lib/stage/carousel.ts), so the preview and
 * the stream show the same handle; the next one slides up into place.
 */

const only = (p: Layer['props']): SocialPlatform[] => String(p.only ?? '').split(',').filter((x): x is SocialPlatform => (SOCIAL_PLATFORMS as readonly string[]).includes(x));

function Entry({ item, p }: { item: HandleItem; p: Layer['props'] }) {
  return (
    <span className="flex min-w-0 items-center" style={{ gap: `${Number(p.size) * 0.35}cqw` }} data-handle={item.platform}>
      <span className="grid place-items-center" style={{ color: String(p.accent) }} aria-label={PLATFORM_LABEL[item.platform]}><SocialGlyph platform={item.platform} size={`${Number(p.size) * 1.05}cqw`} /></span>
      <span className="truncate" style={{ fontWeight: 700 }}>{item.text}</span>
    </span>
  );
}

function Cycle({ items, p, epoch }: { items: HandleItem[]; p: Layer['props']; epoch: number }) {
  const f = useCarouselFrame(items.length, Number(p.seconds) || 5, epoch, 'slide');
  const e = 1 - (1 - f.p) ** 3;
  return (
    <div className="relative h-full w-full overflow-hidden" data-social-index={f.index}>
      {f.prev !== null && <div className="absolute inset-0 flex items-center" style={{ padding: '0 1.2cqw', transform: `translateY(${(-e * 100).toFixed(2)}%)`, opacity: 1 - e }}><Entry item={items[f.prev]} p={p} /></div>}
      <div key={f.slot} className="absolute inset-0 flex items-center" style={{ padding: '0 1.2cqw', transform: f.prev !== null ? `translateY(${((1 - e) * 100).toFixed(2)}%)` : undefined, opacity: f.prev !== null ? e : 1 }}><Entry item={items[f.index]} p={p} /></div>
    </div>
  );
}

export function SocialView({ p, brand, edit, epoch }: { p: Layer['props']; brand: Brand; edit: boolean; epoch: number }) {
  const items = handleList(brand.handles, only(p));
  const look: React.CSSProperties = { background: String(p.background), color: String(p.color), fontSize: `${Number(p.size)}cqw`, borderRadius: '0.6cqw' };
  if (!items.length) return edit ? <div className="grid h-full w-full place-items-center text-center" style={{ ...look, fontSize: '1.2cqw', padding: '0 1cqw' }}>Social handles: add yours in the Brand tab</div> : null;
  if (p.layout === 'row') {
    return (
      <div className="flex h-full w-full items-center overflow-hidden" style={{ ...look, gap: `${Number(p.size) * 1.2}cqw`, padding: '0 1.2cqw' }}>
        {items.map((it) => <Entry key={it.platform} item={it} p={p} />)}
      </div>
    );
  }
  return <div className="h-full w-full" style={look}><Cycle items={items} p={p} epoch={epoch} /></div>;
}
