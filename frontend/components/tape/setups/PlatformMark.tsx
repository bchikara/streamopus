import { BrandTile, BRANDS, type Brand } from '../brands';
import type { Platform } from './api';

/** The platform's own mark where we have one; a neutral tile for Kick and custom RTMP. */
export function PlatformMark({ platform, className = 'h-7 w-7' }: { platform: Platform; className?: string }) {
  if (platform in BRANDS) return <BrandTile name={platform as Brand} className={className} />;
  return (
    <span className={`grid shrink-0 place-items-center rounded-[22%] text-[11px] font-bold ${platform === 'kick' ? 'bg-[#53FC18] text-black' : 'bg-[#2B2E33] text-white'} ${className}`} aria-label={platform === 'kick' ? 'Kick' : 'Custom RTMP'}>
      {platform === 'kick' ? 'K' : 'RTMP'.slice(0, 1)}
    </span>
  );
}
