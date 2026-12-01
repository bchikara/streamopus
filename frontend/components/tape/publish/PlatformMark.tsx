import type { SocialPlatform } from '@/lib/social/socialApi';

const LETTERS: Record<SocialPlatform, string> = { youtube: 'YT', tiktok: 'TT', instagram: 'IG', facebook: 'FB', linkedin: 'in', x: 'X', twitch: 'TW' };

/** A plain mark for a platform (no brand logos): its first letters on grey, outlined. */
export function PlatformMark({ platform, size = 36 }: { platform: SocialPlatform; size?: number }) {
  return (
    <span aria-hidden style={{ width: size, height: size }}
      className="grid shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-[#F6F7F8] text-[12px] font-semibold">
      {LETTERS[platform]}
    </span>
  );
}
