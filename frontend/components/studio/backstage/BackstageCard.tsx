'use client';

import { AlertTriangle, Check as CheckIcon, Minus, X, MessageCircle, ArrowUp, PhoneOff } from 'lucide-react';
import VideoPlayer from '@/components/studio/VideoPlayer';
import { RemoveButton } from './RemoveButton';
import type { Check, Tone } from './checks';

/**
 * One person waiting backstage, as the host or producer sees them: a live
 * preview, their device facts in words, and the two actions that matter
 * (talk to them privately, bring them on). Riverside/StreamYard pattern,
 * with the device truth users asked for (docs/BACKSTAGE_RESEARCH.md).
 */

const TONE: Record<Tone, { cls: string; Icon: typeof CheckIcon }> = {
  ok: { cls: 'text-cue-lime', Icon: CheckIcon },
  warn: { cls: 'text-cue-warn', Icon: AlertTriangle },
  bad: { cls: 'text-cue-danger', Icon: X },
  off: { cls: 'text-cue-faint', Icon: Minus },
};

export interface BackstageCardProps {
  name: string;
  device?: string;
  stream: MediaStream | null;
  camOn: boolean;
  micLevel: number;
  checks: Check[];
  talk: 'none' | 'with-me' | 'with-other';
  talkPartner?: string;
  talkBlockedReason?: string;
  onTalk: () => void;
  onEndTalk: () => void;
  onBringOn: () => void;
  onRemove: () => void;
}

const BTN = 'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 disabled:cursor-not-allowed disabled:opacity-50';

export function BackstageCard(p: BackstageCardProps) {
  return (
    <li className="flex w-[300px] shrink-0 gap-3 rounded-cue-lg border border-white/[0.08] bg-cue-surface p-3" aria-label={`${p.name}, backstage`}>
      <div className="relative h-[84px] w-[112px] shrink-0 overflow-hidden rounded-cue bg-cue-raised">
        {p.stream && p.camOn
          ? <VideoPlayer stream={p.stream} muted mirrored className="h-full w-full object-cover" />
          : <span className="grid h-full w-full place-items-center text-2xl font-semibold text-cue-muted">{p.name.charAt(0).toUpperCase()}</span>}
        <span className="absolute inset-x-1.5 bottom-1.5 h-1 overflow-hidden rounded-full bg-black/50" aria-hidden="true">
          <span className="block h-full rounded-full bg-cue-lime transition-[width] duration-150" style={{ width: `${Math.round(p.micLevel * 100)}%` }} />
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-cue-text">{p.name}</p>
        {p.device && <p className="truncate text-[11px] text-cue-faint">{p.device}</p>}
        <ul className="mt-1.5 space-y-0.5">
          {p.checks.map((c) => {
            const { cls, Icon } = TONE[c.tone];
            return (
              <li key={c.key} className="flex items-center gap-1.5 text-[11px] text-cue-muted" title={c.detail}>
                <Icon className={`h-3 w-3 shrink-0 ${cls}`} aria-hidden="true" />
                <span className="truncate">{c.label}</span>
              </li>
            );
          })}
        </ul>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {p.talk === 'with-me'
            ? <button type="button" onClick={p.onEndTalk} className={`${BTN} bg-cue-lime text-cue-bg`}><PhoneOff className="h-3 w-3" /> End talk</button>
            : <button type="button" onClick={p.onTalk} disabled={p.talk === 'with-other' || Boolean(p.talkBlockedReason)} title={p.talkBlockedReason ?? (p.talk === 'with-other' ? `Talking with ${p.talkPartner}` : 'Talk privately. Not recorded, not heard on stage.')} className={`${BTN} bg-white/[0.08] text-cue-text hover:bg-white/[0.14]`}><MessageCircle className="h-3 w-3" /> Talk</button>}
          <button type="button" onClick={p.onBringOn} className={`${BTN} bg-white text-cue-bg hover:bg-white/90`}><ArrowUp className="h-3 w-3" /> Bring on</button>
          <RemoveButton name={p.name} onRemove={p.onRemove} className={`${BTN} bg-white/[0.08] text-cue-muted hover:bg-cue-danger hover:text-white`} />
        </div>
        {p.talk !== 'none' && (
          <p className="mt-1.5 text-[11px] font-medium text-cue-lime" role="status">
            {p.talk === 'with-me' ? 'Talking privately. The stage can’t hear you.' : `Talking with ${p.talkPartner}`}
          </p>
        )}
      </div>
    </li>
  );
}
