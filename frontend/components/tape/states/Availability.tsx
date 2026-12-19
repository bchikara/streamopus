import Link from 'next/link';
import type { ReactNode } from 'react';
import { BTN_SECONDARY } from '../ui';
import { AVAILABILITY_LABEL, type Availability } from '@/lib/availability';

/**
 * The shared "can I use this here?" pieces (lib/availability.ts has the
 * words). References: Linear's integrations list and Stripe's connected
 * account badges (one status word per row, the next step as the only button),
 * Buffer's channels (unshipped networks are a muted "Coming soon", nothing to
 * press). Tape theme: lime for Ready, a black outline for the creator's move,
 * grey for waiting on Cue. Never red: nothing is broken.
 */

const CHIP_TONE: Record<Availability, string> = {
  ready: 'bg-[#C7F000] text-black ring-1 ring-black',
  connect: 'bg-white text-black ring-[1.5px] ring-black',
  soon: 'bg-[#F6F7F8] text-[#4A4E55] ring-1 ring-[#E3E5E8]',
  'not-available': 'bg-[#F6F7F8] text-[#4A4E55] ring-1 ring-[#E3E5E8]',
};

/**
 * One status word next to a platform: Ready, Connect, Coming soon, Not
 * available. `name` prefixes it ("YouTube: Ready"); `label` replaces the word
 * for a more exact next step in the same tone ("Allow comments"); `title`
 * carries a platform's own reason on hover.
 */
export function AvailabilityChip({ state, name, label, title, testId }: { state: Availability; name?: string; label?: string; title?: string; testId?: string }) {
  return (
    <span data-testid={testId} data-state={state} title={title} className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-medium ${CHIP_TONE[state]}`}>
      {name ? `${name}: ` : ''}{label ?? AVAILABILITY_LABEL[state]}
    </span>
  );
}

/** The creator's move: one line and one Connect button (a link to settings, or an action). */
export function ConnectPrompt({ message, label = 'Connect', href, onClick, busy, testId, children }: {
  message: ReactNode; label?: string; href?: string; onClick?: () => void; busy?: boolean; testId?: string; children?: ReactNode;
}) {
  return (
    <div data-testid={testId} className="space-y-3">
      <p>{message}</p>
      {href
        ? <Link href={href} className={`${BTN_SECONDARY} w-fit`}>{label}</Link>
        : onClick && <button type="button" onClick={onClick} disabled={busy} className={`${BTN_SECONDARY} w-fit`}>{label}</button>}
      {children}
    </div>
  );
}
