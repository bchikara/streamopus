'use client';

import { useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { EyeOff, Eye, Hand, MicOff, Radio } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, ICON_BTN_SM, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { hostFetch } from '@/components/tape/webinar/api';
import { useAudienceCrew, type CrewLine, type PersonAct, type PersonRow } from './useAudienceCrew';

/**
 * More > Attendees: the host's and producers' view of the webinar's watch-page attendees
 * (Zoom Webinars' attendee panel and Q&A, YouTube Studio's live chat
 * moderation, StreamYard's audience comments): a docked side panel, never
 * over the stage. Chat: hide a line, mute its writer. Hands: oldest first,
 * Invite to stage (the attendee gets a banner and joins as a named guest
 * through the green room), Lower, Mute. Questions from the watch page land in
 * Polls and Q&A with everyone else's, where they are answered and put on
 * stream as a lower third.
 */

type Tab = 'chat' | 'hands';
const NOTICE_MS = 5_000;

interface Props { isOpen: boolean; onClose: () => void; socket: Socket | null; sessionId: string; live: boolean }

function ChatRow({ l, muted, onHide, onMute }: { l: CrewLine; muted: boolean; onHide: () => void; onMute: () => void }) {
  return (
    <li className={`flex items-start gap-2 rounded-[12px] bg-white px-3 py-2 ${l.hidden ? 'opacity-60' : ''}`}>
      <p className="min-w-0 flex-1 break-words text-[14px] leading-snug">
        <span className="font-semibold">{l.name}</span> {l.text}
        {l.hidden && <span className={`ml-1.5 ${CHIP}`}>Hidden</span>}
      </p>
      <button type="button" onClick={onHide} aria-label={l.hidden ? `Show message from ${l.name}` : `Hide message from ${l.name}`} title={l.hidden ? 'Show again' : 'Hide'} className={ICON_BTN_SM}>
        {l.hidden ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
      </button>
      {!muted && <button type="button" onClick={onMute} aria-label={`Mute ${l.name} in chat`} title="Mute in chat" className={ICON_BTN_SM}><MicOff size={14} aria-hidden="true" /></button>}
    </li>
  );
}

const INVITE_WORDS: Record<PersonRow['invite'], string> = { none: '', open: 'Invited', used: 'Joined the stage', expired: 'Invite ended' };

function PersonItem({ p, act }: { p: PersonRow; act: (a: PersonAct) => void }) {
  return (
    <li className="space-y-2 rounded-[12px] bg-white px-3 py-2.5">
      <div className="flex items-center gap-2">
        {p.handAt && <Hand size={15} aria-label="Hand raised" />}
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{p.name}</span>
        {p.invite !== 'none' && <span className={CHIP}>{INVITE_WORDS[p.invite]}</span>}
        {p.muted && <span className={CHIP}>Muted in chat</span>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {p.invite !== 'open' && p.invite !== 'used' && <button type="button" onClick={() => act('invite')} className={BTN_PRIMARY_SM}>Invite to stage</button>}
        {p.invite === 'open' && <button type="button" onClick={() => act('uninvite')} className={BTN_SECONDARY}>Take back invite</button>}
        {p.handAt && <button type="button" onClick={() => act('lower')} className={BTN_SECONDARY}>Lower hand</button>}
        <button type="button" onClick={() => act(p.muted ? 'unmute' : 'mute')} className={BTN_SECONDARY}>{p.muted ? 'Let them chat' : 'Mute in chat'}</button>
      </div>
    </li>
  );
}

function WatchPageLive({ sessionId, onNote }: { sessionId: string; onNote: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    const r = await hostFetch('/api/livekit/egress/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomName: sessionId, audienceOnly: true }) }).catch(() => null);
    const b = r ? ((await r.json().catch(() => ({}))) as { error?: string }) : {};
    onNote(r?.ok ? 'Live on the watch page.' : b.error ?? 'The stream did not start. Try again.');
    setBusy(false);
  };
  return (
    <div className="space-y-2 rounded-[12px] bg-white p-3">
      <p className="text-[13px] text-[#4A4E55]">Going live with a setup also plays the show on the watch page. With no other destination, start it here.</p>
      <button type="button" disabled={busy} onClick={() => void start()} className={BTN_PRIMARY_SM}><Radio size={14} aria-hidden="true" /> Go live on the watch page only</button>
    </div>
  );
}

export function AudiencePanel({ isOpen, onClose, socket, sessionId, live }: Props) {
  const { data, failed, retry, hide, person } = useAudienceCrew(socket, sessionId, isOpen);
  const [tab, setTab] = useState<Tab>('chat');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(''), NOTICE_MS);
    return () => window.clearTimeout(id);
  }, [notice]);
  const say = (err: string | null) => { if (err) setNotice(err); };
  const muted = new Set(data?.people.filter((p) => p.muted).map((p) => p.registrantId) ?? []);
  const hands = data?.people.filter((p) => p.handAt).length ?? 0;
  const on = Boolean(data?.webinar && data.settings.enabled && data.configured);
  return (
    <Sheet open={isOpen} onClose={onClose} side="right" docked title="Attendees">
      <div className="space-y-3 bg-[#F6F7F8] p-3 pb-6">
        {failed && <p role="status" className="px-1 text-[13px] text-[#4A4E55]">The attendees did not load. <button type="button" onClick={() => void retry()} className="underline">Try again</button></p>}
        {data && !on && (
          <p className="rounded-[12px] bg-white px-3 py-2 text-[13px] text-[#4A4E55]">
            {!data.webinar ? 'Turn on registration for this session to have attendees on a watch page.' : !data.configured ? 'The watch page feed is not set up on this server yet.' : 'Watching on the event page is off in Registration settings.'}
          </p>
        )}
        {on && !live && <WatchPageLive sessionId={sessionId} onNote={setNotice} />}
        <div role="tablist" aria-label="Attendees' chat or hands" className={SEGMENTED}>
          <button type="button" role="tab" aria-selected={tab === 'chat'} aria-pressed={tab === 'chat'} onClick={() => setTab('chat')} className={`${SEGMENT} flex-1`}>Chat</button>
          <button type="button" role="tab" aria-selected={tab === 'hands'} aria-pressed={tab === 'hands'} onClick={() => setTab('hands')} className={`${SEGMENT} flex-1`}>{hands ? `Hands · ${hands}` : 'Hands'}</button>
        </div>
        {notice && <p role="status" className="rounded-[12px] border-[1.5px] border-black/15 bg-white px-3 py-2 text-[13px]">{notice}</p>}
        {tab === 'chat' ? (
          <ol aria-label="Attendees' chat" className="space-y-1.5">
            {!data?.chat.length && <li className="px-1 text-[13px] text-[#4A4E55]">Attendees' chat shows up here.</li>}
            {data?.chat.map((l) => (
              <ChatRow key={l.id} l={l} muted={muted.has(l.registrantId)} onHide={() => void hide(l.id, !l.hidden).then(say)} onMute={() => void person(l.registrantId, 'mute').then(say)} />
            ))}
          </ol>
        ) : (
          <ul aria-label="Raised hands and invites" className="space-y-2">
            {!data?.people.length && <li className="px-1 text-[13px] text-[#4A4E55]">Raised hands show up here, oldest first.</li>}
            {data?.people.map((p) => <PersonItem key={p.registrantId} p={p} act={(a) => void person(p.registrantId, a).then(say)} />)}
          </ul>
        )}
        <p className="px-1 text-[12px] text-[#4A4E55]">Questions from the watch page are in Polls and Q&amp;A.</p>
      </div>
    </Sheet>
  );
}
