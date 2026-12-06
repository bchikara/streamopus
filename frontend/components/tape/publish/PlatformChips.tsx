import { availabilityOf } from '@/lib/availability';
import type { Account, PlatformInfo } from '@/lib/social/socialApi';
import type { AccountHealth } from '@/lib/social/healthWords';
import { AvailabilityChip } from '../states/Availability';

/**
 * Every publish platform with its one status word (Ready / Connect / Coming
 * soon / Not available), Buffer's channel row: the creator sees at a glance
 * which places work and which need their sign-in, without reading a sentence
 * per platform. `onlyNotReady` keeps the row to what is missing (composer).
 * A platform with an account that lost access shows a small red dot and
 * "Reconnect" (Later's per-profile Reconnect chip); `onlyReconnect` keeps the
 * row to those (the Posts list, under the health banner).
 */
export function PlatformChips({ available, accounts, health, onlyNotReady = false, onlyReconnect = false, testId = 'platform-chips' }: {
  available: PlatformInfo[]; accounts: Account[]; health?: AccountHealth[] | null; onlyNotReady?: boolean; onlyReconnect?: boolean; testId?: string;
}) {
  const lost = (id: string) => accounts.some((a) => a.platform === id && a.status === 'reconnect')
    || (health ?? []).some((h) => h.platform === id && h.state === 'reconnect');
  const rows = available
    .map((p) => ({ p, lost: lost(p.id), state: availabilityOf(p.state, accounts.some((a) => a.platform === p.id && a.status === 'connected')) }))
    .filter((r) => (onlyReconnect ? r.lost : !onlyNotReady || r.p.state !== 'ready' || r.lost));
  if (!rows.length) return null;
  return (
    <ul className="flex flex-wrap items-center gap-1.5" data-testid={testId} aria-label="Platforms">
      {rows.map(({ p, state, lost: off }) => (
        <li key={p.id} className="relative">
          {off && <span aria-hidden className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-[1.5px] border-white bg-[#FF3B1F]" />}
          <AvailabilityChip state={off ? 'connect' : state} name={p.name} label={off ? 'Reconnect' : undefined} testId={`platform-chip-${p.id}`} />
        </li>
      ))}
    </ul>
  );
}
