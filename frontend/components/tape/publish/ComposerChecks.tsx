'use client';

import { CHIP } from '../ui';
import type { ComposeSource, PlatformInfo } from '@/lib/social/socialApi';
import { targetProblems } from '@/lib/social/limits';

/**
 * The composer's live limit lines (Buffer's per-network warnings): what
 * stops this account's post sits under its own section, in plain words,
 * as you type; notes are grey. And the platforms this server cannot post to
 * yet, named once and calmly, never offered as if they worked.
 */

export function targetCheck(info: PlatformInfo | undefined, source: ComposeSource, fields: Record<string, unknown> | undefined) {
  return targetProblems(info?.name ?? '', info?.rules, { sizeBytes: source.sizeBytes, durationSec: source.durationSec, aspect: source.aspect }, fields ?? {});
}

export function TargetChecks({ errors, notes }: { errors: string[]; notes: string[] }) {
  if (!errors.length && !notes.length) return null;
  return (
    <ul className="mt-3 space-y-1 text-[13px]" data-testid="target-checks">
      {errors.map((e) => <li key={e} className="text-[#C42A14]">{e}</li>)}
      {notes.map((n) => <li key={n} className="text-[#6B6F76]">{n}</li>)}
    </ul>
  );
}

export function OtherPlatforms({ available }: { available: PlatformInfo[] }) {
  const later = available.filter((p) => p.state !== 'ready');
  if (!later.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="platforms-later">
      {later.map((p) => (
        <span key={p.id} className={CHIP} title={p.state === 'not-set-up' ? `${p.name} is not set up on this server yet.` : `${p.name} is not available yet.`}>
          {p.name}: {p.state === 'not-set-up' ? 'not set up' : 'not available yet'}
        </span>
      ))}
    </div>
  );
}
