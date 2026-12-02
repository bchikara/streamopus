import { availabilityOf } from '@/lib/availability';
import type { Account, PlatformInfo } from '@/lib/social/socialApi';
import { AvailabilityChip } from '../states/Availability';

/**
 * Every publish platform with its one status word (Ready / Connect / Coming
 * soon / Not available), Buffer's channel row: the creator sees at a glance
 * which places work and which need their sign-in, without reading a sentence
 * per platform. `onlyNotReady` keeps the row to what is missing (composer).
 */
export function PlatformChips({ available, accounts, onlyNotReady = false, testId = 'platform-chips' }: {
  available: PlatformInfo[]; accounts: Account[]; onlyNotReady?: boolean; testId?: string;
}) {
  const rows = available
    .map((p) => ({ p, state: availabilityOf(p.state, accounts.some((a) => a.platform === p.id && a.status === 'connected')) }))
    .filter((r) => !onlyNotReady || r.p.state !== 'ready');
  if (!rows.length) return null;
  return (
    <ul className="flex flex-wrap items-center gap-1.5" data-testid={testId} aria-label="Platforms">
      {rows.map(({ p, state }) => <li key={p.id}><AvailabilityChip state={state} name={p.name} testId={`platform-chip-${p.id}`} /></li>)}
    </ul>
  );
}
