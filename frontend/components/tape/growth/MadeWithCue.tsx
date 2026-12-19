import { Wordmark } from '../SiteChrome';
import { FOCUS } from '../ui';
import type { Badge } from '@/lib/growth/api';

/**
 * "Made with Cue" (gap-growth-loops; Loom's "Made with Loom", Calendly's and
 * Typeform's free-plan footers): one small pill at the foot of a public page,
 * never over the content, linking to the landing page with the creator's
 * referral code. The trial and read-only accounts always show it; a paid plan can turn it off in
 * Settings > Referrals, and then nothing is drawn. Opens in a new tab so the
 * viewer never loses the show they are watching.
 */
export function MadeWithCue({ badge, className = '' }: { badge?: Badge | null; className?: string }) {
  if (!badge?.show) return null;
  return (
    <a href={badge.href} target="_blank" rel="noopener" data-testid="made-with-cue"
      className={`inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium text-black hover:bg-[#F6F7F8] ${FOCUS} ${className}`}>
      Made with <Wordmark className="!gap-1 !text-[14px]" />
    </a>
  );
}
