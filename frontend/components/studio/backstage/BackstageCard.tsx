'use client';

import { TilePhoto } from '@/components/studio/TilePhoto';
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
  ok: { cls: 'text-black', Icon: CheckIcon },
  warn: { cls: 'text-black', Icon: AlertTriangle },
  bad: { cls: 'text-[#C42A14]', Icon: X },
  off: { cls: 'text-[#9AA0A8]', Icon: Minus },
};

export interface BackstageCardProps {
  name: string;
  device?: string;
  stream: MediaStream | null;
  /** Their photo while the camera is off; initials without one. */
  photo?: string | null;
  camOn: boolean;
  micLevel: number;
  checks: Check[];
  talk: 'none' | 'with-me' | 'with-other';
  talkPartner?: string;
  talkBlockedReason?: string;
  onTalk: () => void;
  onEndTalk: () => void;
  onBringOn: () => void;
  /** Same name as a guest whose seat on stage is empty (a rejoin from a new device): give them that seat back. */
  onTakeSeat?: () => void;
  onRemove: () => void;
  /** Asked onto the stage, still to agree to be recorded (backend utils/recordingConsent.ts). */
  waitingConsent?: boolean;
}

const BTN = 'flex items-center gap-1.5 rounded-full px-3 py-1 max-sm:min-h-11 text-[12px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black disabled:cursor-not-allowed disabled:opacity-50';

export function BackstageCard(p: BackstageCardProps) {
  return (
    <li className="flex w-[320px] shrink-0 gap-3 max-sm:w-[min(300px,calc(100vw-40px))] rounded-[16px] md:rounded-[20px] border-[1.5px] border-black bg-white p-3" aria-label={`${p.name}, backstage`}>
      <div className="relative h-[84px] w-[112px] shrink-0 max-sm:h-[72px] max-sm:w-[96px] overflow-hidden rounded-[12px] bg-[#111]">
        {p.stream && p.camOn
          ? <VideoPlayer stream={p.stream} muted className="h-full w-full object-cover" />
          : <span className="grid h-full w-full place-items-center"><span className="grid h-14 w-14 place-items-center overflow-hidden rounded-full text-2xl font-semibold text-white/70 max-sm:h-12 max-sm:w-12"><TilePhoto src={p.photo} fallback={p.name.charAt(0).toUpperCase()} /></span></span>}
        <span className="absolute inset-x-1.5 bottom-1.5 h-1 overflow-hidden rounded-full bg-black/50" aria-hidden="true">
          <span className="block h-full rounded-full bg-[#C7F000] transition-[width] duration-150" style={{ width: `${Math.round(p.micLevel * 100)}%` }} />
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold text-black">{p.name}</p>
        {p.device && <p className="truncate text-[12px] text-[#4A4E55]">{p.device}</p>}
        <ul className="mt-1.5 space-y-0.5">
          {p.checks.map((c) => {
            const { cls, Icon } = TONE[c.tone];
            return (
              <li key={c.key} className="flex items-center gap-1.5 text-[12px] text-[#4A4E55]" title={c.detail}>
                <Icon className={`h-3 w-3 shrink-0 ${cls}`} aria-hidden="true" />
                <span className="truncate">{c.label}</span>
              </li>
            );
          })}
        </ul>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {p.talk === 'with-me'
            ? <button type="button" onClick={p.onEndTalk} className={`${BTN} border-[1.5px] border-black bg-white text-black hover:bg-[#F6F7F8]`}><PhoneOff className="h-3 w-3" /> End talk</button>
            : <button type="button" onClick={p.onTalk} disabled={p.talk === 'with-other' || Boolean(p.talkBlockedReason)} title={p.talkBlockedReason ?? (p.talk === 'with-other' ? `Talking with ${p.talkPartner}` : 'Talk privately. Not recorded, not heard on stage.')} className={`${BTN} border-[1.5px] border-black bg-white text-black hover:bg-[#F6F7F8]`}><MessageCircle className="h-3 w-3" /> Talk</button>}
          {p.onTakeSeat
            ? <button type="button" onClick={p.onTakeSeat} data-testid="backstage-take-seat" title={`If this is ${p.name} again on another device, they go back to their seat on stage`} className={`${BTN} border-[1.5px] border-black bg-[#C7F000] text-black`}><ArrowUp className="h-3 w-3" /> Back to their seat</button>
            : p.waitingConsent
              ? <button type="button" disabled className={`${BTN} border-[1.5px] border-black bg-white text-black`}><ArrowUp className="h-3 w-3" /> Asked</button>
              : <button type="button" onClick={p.onBringOn} className={`${BTN} border-[1.5px] border-black bg-[#C7F000] text-black`}><ArrowUp className="h-3 w-3" /> Bring on</button>}
          <RemoveButton name={p.name} onRemove={p.onRemove} className={`${BTN} text-[#4A4E55] hover:bg-[#FF3B1F] hover:text-white`} />
        </div>
        {p.waitingConsent && <p className="mt-1.5 text-[12px] text-[#4A4E55]" role="status">Waiting for {p.name} to agree to be recorded.</p>}
        {p.onTakeSeat && <p className="mt-1.5 text-[12px] text-[#4A4E55]">{p.name} rejoined from another device. Their seat on stage is empty.</p>}
        {p.talk !== 'none' && (
          <p className="mt-1.5 text-[12px] font-medium text-black" role="status">
            {p.talk === 'with-me' ? 'Talking privately. The stage can’t hear you.' : `Talking with ${p.talkPartner}`}
          </p>
        )}
      </div>
    </li>
  );
}
