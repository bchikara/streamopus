'use client';

import { useState } from 'react';
import { ChevronUp, Mic, MicOff } from 'lucide-react';
import { DockButton, ITEM, Popover } from '@/components/studio/StudioControlBar';
import { DockDeviceList, Radio } from '@/components/studio/DockDeviceList';
import { useAudioLevel } from '@/hooks/useAudioLevel';
import type { Talkback } from './useTalkback';

/**
 * The producer's talk control in the dock, in place of mic and camera
 * (producers never publish a camera, and their mic is push-to-talk only).
 * Descript's Control Room: push-to-talk to everyone or to one person. Hold
 * the button, or hold Space, to talk; let go to stop. The target picker sits
 * on the button's small arrow like the mic menu does for everyone else.
 */

export interface TalkbackPerson { userId: string; name: string; where: 'on stage' | 'backstage' }

export function targetLabel(target: string, people: TalkbackPerson[]): string {
  if (target === 'host') return 'the host';
  if (target === 'all') return 'everyone';
  return people.find((p) => p.userId === target)?.name ?? 'the host';
}

export function ProducerTalkback({ talkback, people, isRecording }: { talkback: Talkback; people: TalkbackPerson[]; isRecording: boolean }) {
  const [open, setOpen] = useState(false);
  const level = useAudioLevel(talkback.micStream, talkback.talking);
  const to = targetLabel(talkback.target, people);
  const choose = (id: string) => { talkback.setTarget(id); setOpen(false); };
  const option = (id: string, label: string, sub?: string) => (
    <button key={id} type="button" role="menuitemradio" aria-checked={talkback.target === id} onClick={() => choose(id)} className={`${ITEM} ${talkback.target === id ? 'font-semibold' : ''}`}>
      <Radio on={talkback.target === id} />
      <span className="min-w-0 flex-1 truncate">{label}{sub && <span className="block text-[12px] font-normal text-[#4A4E55]">{sub}</span>}</span>
    </button>
  );
  return (
    <div className="flex items-center gap-2">
      <DockButton label={talkback.talking ? `Talking to ${to}` : `Hold to talk · ${to}`} active={talkback.talking} pressed={talkback.talking}
        level={talkback.talking ? level : 0} disabled={!talkback.ready}
        title={`Hold to talk to ${to} (or hold Space). Viewers and recordings never hear you.`}
        icon={talkback.talking ? <Mic size={19} /> : <MicOff size={19} />}>
        <span className="absolute inset-0 rounded-full" data-testid="producer-talk"
          onPointerDown={(e) => { if (!talkback.ready) return; e.currentTarget.setPointerCapture(e.pointerId); talkback.start(); }}
          onPointerUp={talkback.stop} onPointerCancel={talkback.stop} onLostPointerCapture={talkback.stop}
          onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); talkback.start(); } }}
          onKeyUp={(e) => { if (e.key === 'Enter' || e.key === ' ') talkback.stop(); }}
          role="button" tabIndex={0} aria-pressed={talkback.talking} aria-label={`Hold to talk to ${to}`} />
        <button type="button" aria-label="Who hears you when you talk" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="producer-talk-target"
          className="absolute -right-1.5 -top-0.5 grid h-6 w-6 place-items-center rounded-full border-[1.5px] border-black bg-white text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"><ChevronUp size={12} /></button>
        <Popover open={open} onClose={() => setOpen(false)}>
          <p className="px-4 pb-1 pt-3 text-[12px] font-semibold uppercase tracking-wide text-[#6B6F76]">Talk to</p>
          {option('host', 'Host')}
          {option('all', 'Everyone in the studio', 'Host, guests and producers. Never the stream.')}
          {people.map((p) => option(p.userId, p.name, p.where))}
          <div className="mt-1 border-t border-black/10"><DockDeviceList kind="microphone" locked={isRecording} onPicked={() => setOpen(false)} /></div>
        </Popover>
      </DockButton>
    </div>
  );
}
