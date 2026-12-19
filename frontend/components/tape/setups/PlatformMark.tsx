import { BrandTile, BRANDS, type Brand } from '../brands';
import type { Platform } from './api';

/** Tiles for platforms without a mark in Simple Icons' brand set here: their colour and initial. */
const TILE: Partial<Record<Platform, { bg: string; fg: string; letter: string; name: string }>> = {
  kick: { bg: '#53FC18', fg: '#000', letter: 'K', name: 'Kick' },
  rumble: { bg: '#85C742', fg: '#000', letter: 'R', name: 'Rumble' },
  trovo: { bg: '#19D66B', fg: '#000', letter: 'T', name: 'Trovo' },
  dlive: { bg: '#FFD300', fg: '#000', letter: 'D', name: 'DLive' },
};

/** The platform's own mark where we have one; a coloured initial for the others and a neutral tile for custom RTMP. */
export function PlatformMark({ platform, className = 'h-7 w-7' }: { platform: Platform; className?: string }) {
  if (platform in BRANDS) return <BrandTile name={platform as Brand} className={className} />;
  const tile = TILE[platform] ?? { bg: '#2B2E33', fg: '#fff', letter: 'R', name: 'Custom RTMP' };
  return (
    <span style={{ backgroundColor: tile.bg, color: tile.fg }} className={`grid shrink-0 place-items-center rounded-[22%] text-[11px] font-bold ${className}`} aria-label={tile.name}>
      {tile.letter}
    </span>
  );
}
