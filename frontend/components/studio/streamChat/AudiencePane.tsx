'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { ArrowDown, Loader2, Radio } from 'lucide-react';
import { BTN_SECONDARY, FOCUS, SEGMENT } from '@/components/tape/ui';
import { PLATFORM_LABEL, filterBy, statusLine, type ChatPlatform, type PlatformStatus, type StreamChatMessage } from '@/lib/studio/streamChat';
import { startConnect } from '@/lib/social/socialApi';
import { useStreamChat } from './useStreamChat';
import { AudienceRow } from './AudienceRow';
import { AudienceComposer } from './AudienceComposer';
import { HighlightLane } from './HighlightLane';

/**
 * The Stream chat tab of the studio chat: every destination's chat in one feed
 * for the host and producers. Patterns, from docs/setups/04-live-chat-audience.md:
 * - Restream Chat / Ecamm Comments: one merged feed, the platform on every
 *   message, a per-platform filter.
 * - StreamYard comments: one click puts a comment on stream, one click takes
 *   it off; the featured one is marked in the list.
 * - Twitch chat: when you scroll up to read, the feed stops moving and a
 *   "New messages" button takes you back down (it never yanks you away).
 * - Connection problems are one calm line per platform (Meet/Discord: the
 *   problem sits on the thing that has it, nothing blocks the panel).
 * - YouTube Studio's Super Chat ticker: paid and member events in a lane above
 *   the feed (HighlightLane.tsx); Twitch mod view / YouTube Studio: moderation
 *   on the message (ModMenu.tsx).
 */

/** Allow moderation: the platform's consent in a new tab (the show keeps running); Facebook's comment permission is its 'engage'. */
function allowModeration(platform: 'youtube' | 'twitch' | 'facebook'): Promise<{ ok: boolean; message?: string }> {
  return startConnect(platform, platform === 'facebook' ? ['publish', 'engage'] : 'moderate', true);
}

const NEAR_BOTTOM_PX = 120;

function dotOf(s: PlatformStatus): string {
  if (s.state === 'connected') return 'bg-[#C7F000] ring-1 ring-black';
  if (s.state === 'failed') return 'bg-[#FF3B1F]';
  if (s.state === 'connecting') return 'bg-[#C9CDD2] animate-pulse';
  return 'border border-[#4A4E55] bg-white';
}

function Filters({ statuses, value, onPick }: { statuses: PlatformStatus[]; value: ChatPlatform | 'all'; onPick: (p: ChatPlatform | 'all') => void }) {
  return (
    <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1" role="group" aria-label="Show chat from">
      <button type="button" aria-pressed={value === 'all'} onClick={() => onPick('all')} className={`${SEGMENT} shrink-0 border-[1.5px] border-black !px-3 !py-1 text-[13px]`}>All</button>
      {statuses.map((s) => (
        <button key={s.platform} type="button" aria-pressed={value === s.platform} onClick={() => onPick(s.platform)}
          title={s.reason || `${PLATFORM_LABEL[s.platform]} connected`}
          className={`${SEGMENT} inline-flex shrink-0 items-center gap-1.5 border-[1.5px] border-black !px-3 !py-1 text-[13px]`}>
          <span className={`h-2 w-2 rounded-full ${dotOf(s)}`} aria-hidden="true" />
          {PLATFORM_LABEL[s.platform]}
          <span className="sr-only">{s.state === 'connected' ? ', connected' : `, ${s.state.replace('-', ' ')}`}</span>
        </button>
      ))}
    </div>
  );
}

function MaskSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className={`inline-flex items-center gap-2 rounded-full text-[13px] text-black ${FOCUS}`}>
      <span aria-hidden className={`relative block h-5 w-9 shrink-0 rounded-full border-[1.5px] border-black transition-colors ${on ? 'bg-[#C7F000]' : 'bg-white'}`}>
        <span className={`absolute left-0 top-[1.5px] h-3.5 w-3.5 rounded-full bg-black transition-transform ${on ? 'translate-x-[17px]' : 'translate-x-[2px]'}`} />
      </span>
      Mask rude words
    </button>
  );
}

function Empty({ statuses }: { statuses: PlatformStatus[] }) {
  const destinations = statuses.filter((s) => s.platform !== 'cue');
  return (
    <div className="mt-auto px-2 pb-1">
      <Radio className="mb-2 h-6 w-6 text-black/30" aria-hidden="true" />
      <p className="text-[14px] font-medium text-black">{destinations.length ? 'No viewer messages yet' : 'Your viewers’ chat shows here'}</p>
      <p className="mt-0.5 text-[13px] text-[#4A4E55]">
        {destinations.length
          ? 'Chat from every place you stream to lands here as it comes in.'
          : 'Go live with a setup that streams to YouTube or Twitch, and their chat joins this feed.'}
      </p>
    </div>
  );
}

function useFollow(count: number) {
  const box = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  useLayoutEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [count, follow]);
  const onScroll = () => {
    const el = box.current;
    if (el) setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX);
  };
  return { box, follow, onScroll, toBottom: () => setFollow(true) };
}

export function AudiencePane({ socket, sessionId }: { socket: Socket | null; sessionId: string }) {
  const { state, act } = useStreamChat(socket, sessionId);
  const [filter, setFilter] = useState<ChatPlatform | 'all'>('all');
  const [replyTo, setReplyTo] = useState<StreamChatMessage | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const shown = useMemo(() => filterBy(state?.messages ?? [], filter), [state?.messages, filter]);
  const { box, follow, onScroll, toBottom } = useFollow(shown.length);
  useEffect(() => { if (notice) { const t = window.setTimeout(() => setNotice(''), 6000); return () => window.clearTimeout(t); } return undefined; }, [notice]);

  const run = async (key: string, action: Parameters<typeof act>[0]): Promise<boolean> => {
    setBusy(key);
    const r = await act(action);
    setBusy(null);
    setNotice(r.ok ? '' : r.message);
    return r.ok;
  };

  if (!state) {
    return <div className="flex flex-1 items-center justify-center" role="status" aria-label="Loading audience chat"><Loader2 className="h-6 w-6 animate-spin text-black/40" /></div>;
  }
  const problem = statusLine(state.statuses);
  const air = state.air;
  const toggleAir = (m: StreamChatMessage) => void run(m.id, air?.id === m.id ? { type: 'air-off' } : { type: 'air', id: m.id });
  const onAllow = (p: 'youtube' | 'twitch' | 'facebook') => {
    void allowModeration(p).then((r) => setNotice(r.ok ? `Finish allowing moderation in the new tab, then try again here.` : r.message ?? 'Could not start connecting.'));
  };
  return (
    <>
      <div className="flex-shrink-0 space-y-2 border-b border-[#E3E5E8] px-3 py-2.5">
        <Filters statuses={state.statuses} value={filter} onPick={setFilter} />
        {problem && <p className="px-1 text-[13px] text-[#4A4E55]">{problem}</p>}
        <div className="flex items-center justify-between gap-2">
          <MaskSwitch on={state.mask} onChange={(on) => void run('mask', { type: 'mask', on })} />
          {air && <button type="button" className={`${BTN_SECONDARY} !px-3 !py-1 text-[13px]`} disabled={busy !== null} onClick={() => void run('air-off', { type: 'air-off' })}>Take off stream</button>}
        </div>
      </div>
      <HighlightLane lane={state.highlights} mask={state.mask} air={air} busy={busy !== null} onShow={toggleAir} />
      <div className="relative min-h-0 flex-1">
        <div ref={box} onScroll={onScroll} className="h-full overflow-y-auto overflow-x-hidden px-2 pt-2">
          <ul className="flex min-h-full flex-col gap-1 pb-3" aria-label="Stream chat messages" aria-live="off">
            {shown.length === 0 && <Empty statuses={state.statuses} />}
            {shown.map((m) => (
              <AudienceRow key={m.id} m={m} mask={state.mask} onAir={air?.id === m.id} busy={busy === m.id}
                onShow={() => toggleAir(m)} statuses={state.statuses} onAllow={onAllow}
                onMod={(action) => { if (replyTo?.id === m.id) setReplyTo(null); void run(m.id, { type: action, id: m.id }); }}
                onHide={(hidden) => { if (hidden && replyTo?.id === m.id) setReplyTo(null); void run(m.id, { type: hidden ? 'hide' : 'unhide', id: m.id }); }}
                onReply={() => setReplyTo(m)} />
            ))}
          </ul>
        </div>
        {!follow && (
          <button type="button" onClick={toBottom} className={`${BTN_SECONDARY} absolute bottom-3 left-1/2 -translate-x-1/2 !py-1 text-[13px] shadow-[0_3px_0_0_#000]`}>
            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" /> Jump to newest
          </button>
        )}
      </div>
      {notice && <p role="status" className="flex-shrink-0 px-4 pb-1 pt-2 text-[13px] text-[#4A4E55]">{notice}</p>}
      <AudienceComposer to={replyTo} statuses={state.statuses} onCancel={() => setReplyTo(null)}
        onSend={async (text) => { if (!replyTo) return false; const ok = await run('reply', { type: 'reply', id: replyTo.id, text }); if (ok) setReplyTo(null); return ok; }} />
    </>
  );
}
