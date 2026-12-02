'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { BTN_SECONDARY, FOCUS } from '../ui';
import { AvailabilityChip } from '../states/Availability';
import { comingSoonLine, type Availability } from '@/lib/availability';
import type { EngageAccount, EngagePlatformStatus } from '@/lib/engage/engageApi';
import { platformName, standing, type EngageStanding } from '@/lib/engage/platforms';
import { startConnect, isSocialPlatform } from '@/lib/social/socialApi';

/**
 * The comment inbox's platforms at a glance: one chip per platform (Ready /
 * Allow comments / Connect / Coming soon / Not available) with the connected
 * accounts named beside it, and one line for each that needs something.
 * Patterns: Sprout Social's and Buffer's channel rows (every network in one
 * strip, each with its own state, so a missing YouTube never hides a working
 * Instagram), Linear's integrations (the next step is a button on the row),
 * Stripe's account badges (one status word). Only the creator's own moves
 * get a button; what Cue has not turned on yet is a quiet line.
 */

const CHIP_STATE: Record<EngageStanding, { state: Availability; label?: string }> = {
  ready: { state: 'ready' },
  allow: { state: 'connect', label: 'Allow comments' },
  connect: { state: 'connect' },
  soon: { state: 'soon' },
  'not-available': { state: 'not-available' },
};

function AllowButton({ platform, onProblem }: { platform: string; onProblem: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  if (!isSocialPlatform(platform)) return null;
  const go = async () => {
    setBusy(true);
    // 'engage' always brings 'publish' on the server (oauth.ts withImplied); sent both to say what is asked.
    const r = await startConnect(platform, ['publish', 'engage'], false);
    if (!r.ok) { setBusy(false); onProblem(r.message); }
  };
  return (
    <button type="button" onClick={() => { void go(); }} disabled={busy} className={`${BTN_SECONDARY} px-3 py-1 text-[13px]`}>
      {busy && <Loader2 size={13} className="animate-spin" aria-hidden />}Allow comments on {platformName(platform)}
    </button>
  );
}

/** One line per platform that needs something. Ready says nothing; "Not available" keeps the platform's own reason on its chip. */
function Line({ p, at, onProblem }: { p: EngagePlatformStatus; at: EngageStanding; onProblem: (m: string) => void }) {
  const name = platformName(p.platform);
  if (at === 'allow') return <li className="flex flex-wrap items-center gap-2"><span>{name}: connected for publishing; Cue needs your permission to read and answer comments.</span><AllowButton platform={p.platform} onProblem={onProblem} /></li>;
  if (at === 'connect') return <li>{name}: <Link href="/dashboard/settings?s=publishing" className={`font-medium underline ${FOCUS}`}>connect an account</Link> to answer comments there.</li>;
  if (at === 'soon') return <li>{comingSoonLine(`${name} comments`, undefined, true)}</li>;
  return null;
}

export function EngagePlatforms({ platforms, accounts }: { platforms: EngagePlatformStatus[]; accounts: EngageAccount[] }) {
  const [problem, setProblem] = useState('');
  const rows = platforms.map((p) => ({ p, at: standing(p, accounts), mine: accounts.filter((a) => a.platform === p.platform) }));
  return (
    <div data-testid="engage-platforms" className="space-y-3">
      <ul aria-label="Comment platforms" className="flex flex-wrap items-center gap-1.5">
        {rows.map(({ p, at, mine }) => (
          <li key={p.platform} className="inline-flex items-center gap-1.5">
            <AvailabilityChip state={CHIP_STATE[at].state} label={CHIP_STATE[at].label} name={platformName(p.platform)} title={at === 'not-available' ? p.message : undefined} testId={`engage-platform-${p.platform}`} />
            {mine.length > 0 && <span className="text-[13px] text-[#4A4E55]">{mine.map((a) => a.name).join(', ')}</span>}
          </li>
        ))}
      </ul>
      <ul className="space-y-1.5 text-[14px] text-[#4A4E55]">
        {rows.map(({ p, at }) => <Line key={p.platform} p={p} at={at} onProblem={setProblem} />)}
      </ul>
      {problem && <p role="alert" className="text-[14px] text-[#C42A14]">{problem}</p>}
    </div>
  );
}
