'use client';

import { SocialGlyph } from '@/components/stage/SocialGlyph';
import { PLATFORM_LABEL, SOCIAL_PLATFORMS, normalizeHandle, type SocialHandles, type SocialPlatform } from '@/lib/stage/handles';

/**
 * The brand kit's social handles, drawn by the Social handles widget in any
 * scene. Pattern: Linktree and StreamYard's brand panel, one row per platform
 * that takes either a handle or a pasted profile link; on leaving the field
 * it shows what will be on screen, so nobody has to know the @ rules.
 */

const FIELD = 'min-w-0 flex-1 rounded-[12px] border-[1.5px] border-[#D5D8DC] bg-white px-3 py-2 text-[15px] focus:border-black focus:outline-none';
const HINT: Record<SocialPlatform, string> = {
  youtube: '@yourchannel or its link', twitch: 'yourname or its link', x: '@you or its link', instagram: '@you or its link',
  tiktok: '@you or its link', linkedin: 'in/you or its link', website: 'yoursite.com',
};

export function HandlesSection({ handles, onChange, heading }: { handles: SocialHandles; onChange: (h: SocialHandles) => void; heading: string }) {
  const set = (p: SocialPlatform, v: string) => onChange({ ...handles, [p]: v });
  const tidy = (p: SocialPlatform) => onChange({ ...handles, [p]: normalizeHandle(p, handles[p] ?? '') });
  return (
    <section className="space-y-2">
      <h3 className={heading}>Social handles</h3>
      <p className="text-[13px] text-[#6B6F76]">Shown by the Social handles widget. Paste a profile link or type the handle.</p>
      <div className="space-y-1.5">
        {SOCIAL_PLATFORMS.map((p) => (
          <label key={p} className="flex items-center gap-2 text-[14px]">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-[#F6F7F8] text-black"><SocialGlyph platform={p} size="18px" /></span>
            <span className="w-20 shrink-0 text-[13px] text-[#4A4E55]">{PLATFORM_LABEL[p]}</span>
            <input aria-label={`${PLATFORM_LABEL[p]} handle`} value={handles[p] ?? ''} placeholder={HINT[p]} maxLength={200} onChange={(e) => set(p, e.target.value)} onBlur={() => tidy(p)} className={FIELD} />
          </label>
        ))}
      </div>
    </section>
  );
}
