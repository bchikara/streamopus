'use client';

import { Lock } from 'lucide-react';
import { Switch } from '../settings/parts';
import { aiRow, type AiHow } from '@/lib/social/aiLabel';

/**
 * The AI label inside one platform's section of the composer.
 *
 * YouTube Studio pattern (Details > "Altered content" / "AI use" Yes-No):
 * the disclosure is an ordinary field of the upload, next to "made for
 * kids", not a separate step. When YouTube already knows the video is
 * synthetic (its own AI tools, C2PA), the answer is set for you and cannot be
 * changed. TikTok's "AI-generated content" switch under More options works
 * the same way, and an auto-applied label cannot be removed by the creator.
 *
 * So: a video made with Cue's AI avatar shows the switch on and locked with
 * one calm line saying why (no warning colour, no confirm dialog). Platforms
 * with no API field say the words carry the line; a TikTok draft says to
 * turn it on in TikTok. Any other video gets the switch off, as an option.
 */
export function AiLabelRow({ how, aiMade, asked, platform, onAsk }: {
  how: AiHow; aiMade: boolean; asked: boolean; platform: string; onAsk: (on: boolean) => void;
}) {
  const row = aiRow(how, aiMade, asked, platform);
  if (row.kind === 'hidden') return null;
  if (row.kind === 'switch') {
    return (
      <div data-testid="ai-label" data-locked={row.locked ? 'true' : 'false'} className="mt-3 flex items-start justify-between gap-4 rounded-[14px] bg-[#F6F7F8] p-3">
        <span className="min-w-0">
          <span className="flex items-center gap-1.5 text-[15px] font-medium">{row.locked && <Lock size={14} aria-hidden />}AI-generated</span>
          <span className="block text-[13px] text-[#4A4E55]">{row.text}</span>
        </span>
        <Switch label={`Label as AI-generated on ${platform}`} on={row.on} disabled={row.locked} onChange={onAsk} />
      </div>
    );
  }
  return (
    <p data-testid="ai-label" data-locked="true" className="mt-3 flex items-start gap-1.5 rounded-[14px] bg-[#F6F7F8] p-3 text-[13px] text-[#4A4E55]">
      <Lock size={14} className="mt-0.5 shrink-0" aria-hidden />{row.text}
    </p>
  );
}
