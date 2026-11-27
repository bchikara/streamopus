'use client';

import type { ReactNode } from 'react';
import { Hand, MessageSquareText, Mic, MicOff, Users, Video, VideoOff, X } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import { HandQueue } from '@/components/studio/HandQueue';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import { GuestRulesCard } from '@/components/studio/GuestRules';
import type { GuestCan } from '@/lib/studio/routing';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, LIST_CARD } from '@/components/tape/ui';
import { PersonUploadTag, useFreshUploads, useUploadingNames } from '@/components/studio/upload/PersonUpload';
import { useMyUpload } from '@/lib/recording/uploadProgressStore';
import { toReport, waitingLine, type UploadReport } from '@/lib/recording/uploadProgress';
import { RoleMenu } from '@/components/studio/roles/RoleMenu';
import type { PersonAction } from '@/lib/studio/attendeeControls';

interface SidebarUser {
  name?: string;
  email?: string;
}

interface ParticipantsSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  isHost: boolean;
  role: string;
  user: SidebarUser | null | undefined;
  participants: Map<string, StudioParticipant>;
  isMicOn: boolean;
  isCameraOn: boolean;
  onInvite: () => void;
  /** Host and producers: mute every guest's mic (they can unmute themselves). */
  onMuteAll?: () => void;
  /** Host and producers: what guests may do. */
  guestRules?: { rules: GuestCan; onChange: (key: keyof GuestCan, on: boolean) => void; mayUnmute: string[]; onAskUnmute: (userId: string) => void };
  /** Host and producers: send this person a private cue card (studio/cue). */
  onCue?: (userId: string) => void;
  /** Host only: each person's role menu (Make producer / Make guest). */
  roleMenu?: { sessionId: string; isRecording: boolean };
  /** Host and producers: per-person stage controls (attendee/PersonControls) and the hand queue's actions. */
  personControls?: (p: StudioParticipant) => ReactNode;
  onPersonAction?: (action: PersonAction, userId: string) => void;
  /** Host and producers: more cards under the guest rules (who can advance slides). */
  extra?: ReactNode;
  /** Host and producers: people away in breakout rooms, userId -> room name ("In Design"). */
  away?: ReadonlyMap<string, string>;
}

/** Row-sized ui.ts buttons; 44 px tall on phones. */
const SMALL = '!px-3 !py-1 !text-[13px] max-sm:min-h-11';

function Person({ name, sub, badge, micOn, camOn, hand, you, ask, offStage, upload, cue, menu }: { name: string; sub?: string; badge?: string; micOn: boolean; camOn: boolean; hand?: boolean; you?: boolean; ask?: { asked: boolean; onAsk: () => void }; offStage?: boolean; upload?: UploadReport; cue?: () => void; menu?: ReactNode }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border-[1.5px] border-black text-[14px] font-semibold ${you ? 'bg-[#C7F000]' : 'bg-white'}`}>{name.charAt(0).toUpperCase() || 'G'}</span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 truncate text-[14px] font-medium text-black">
          <span className="truncate">{name}{you ? ' (you)' : ''}</span>
          {badge && <span className="rounded-full bg-black px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">{badge}</span>}
        </p>
        {sub && <p className="truncate text-[12px] text-[#4A4E55]">{sub}</p>}
      </div>
      <PersonUploadTag report={upload} name={you ? 'You' : name} />
      {hand && <Hand size={16} aria-label="Hand raised" />}
      {cue && <button type="button" onClick={cue} aria-label={`Cue card to ${name}`} title="Cue card" data-testid="person-cue" className={`grid h-7 w-7 max-sm:h-11 max-sm:w-11 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><MessageSquareText size={15} /></button>}
      {ask && !micOn && <button type="button" onClick={ask.onAsk} disabled={ask.asked} aria-label={ask.asked ? `${name} can unmute now` : `Ask ${name} to unmute`} className={`${BTN_SECONDARY} ${SMALL} shrink-0`}>{ask.asked ? 'Asked' : 'Ask to unmute'}</button>}
      {/* A producer's mic is push-to-talk and they have no camera: no red "muted" for them, it is their normal state. */}
      {offStage ? <span className={`grid h-7 w-7 place-items-center rounded-full ${micOn ? 'bg-[#C7F000] text-black' : 'text-black/40'}`} aria-label={micOn ? 'Talking' : 'Listening'}>{micOn ? <Mic size={15} /> : <MicOff size={15} />}</span> : <>
      <span className={`grid h-7 w-7 place-items-center rounded-full ${micOn ? 'text-black' : 'bg-[#FF3B1F] text-white'}`} aria-label={micOn ? 'Mic on' : 'Muted'}>{micOn ? <Mic size={15} /> : <MicOff size={15} />}</span>
      <span className="grid h-7 w-7 place-items-center text-black/60" aria-label={camOn ? 'Camera on' : 'Camera off'}>{camOn ? <Video size={15} /> : <VideoOff size={15} />}</span>
      </>}
      {menu}
    </li>
  );
}

export function ParticipantsSidebar({
  isOpen,
  onClose,
  isHost,
  role,
  user,
  participants,
  isMicOn,
  isCameraOn,
  onInvite,
  onMuteAll,
  guestRules,
  onCue,
  roleMenu,
  personControls,
  onPersonAction,
  extra,
  away,
}: ParticipantsSidebarProps) {
  // Non-modal: you check who is here while running the show, so the room stays
  // usable. Invite lives in the top bar; it is repeated only in the empty state.
  const everyone = Array.from(participants.values());
  // Descript's People tab: producers sit under "Not recorded", so everyone can see who is listening.
  const people = everyone.filter((p) => p.role !== 'producer');
  const producers = everyone.filter((p) => p.role === 'producer');
  const meProducer = role === 'producer';
  const awayLine = (p: StudioParticipant): string | undefined => (away?.has(p.userId) ? `In ${away.get(p.userId)}` : undefined);
  const myName = user?.name || (isHost ? 'Host' : 'You');
  // Host and producers both invite (server: controllers/inviteController.ts).
  const runs = isHost || role === 'producer';
  const myUpload = useMyUpload();
  const uploads = useFreshUploads();
  const waiting = waitingLine(useUploadingNames(participants));
  const menuFor = (p: StudioParticipant) => roleMenu && (p.role === 'guest' || p.role === 'producer')
    ? <RoleMenu sessionId={roleMenu.sessionId} userId={p.userId} name={p.userName || 'Guest'} role={p.role} recording={roleMenu.isRecording} />
    : undefined;
  return (
    <Sheet
      open={isOpen}
      onClose={onClose}
      side="right"
      width="sm:w-[380px]"
      docked
      header={
        <div className="flex flex-shrink-0 items-center justify-between border-b-[1.5px] border-black px-4 py-3.5">
          <h2 id="cue-sheet-title" className="flex items-center gap-2 font-tape-display text-[18px] font-medium text-black">
            People <span className="text-[14px] font-normal text-[#4A4E55]">{participants.size + 1}</span>
          </h2>
          <button type="button" onClick={onClose} aria-label="Close people" className={`grid h-8 w-8 max-sm:h-11 max-sm:w-11 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}>
            <X size={16} />
          </button>
        </div>
      }
    >
      <div className="space-y-4 p-4">
        <HandQueue participants={participants} canRun={runs} onMuteAll={onMuteAll} onAction={onPersonAction}
          unmuteRule={guestRules ? { mustAllow: !guestRules.rules.unmute, onChange: (must) => guestRules.onChange('unmute', !must) } : undefined} />

        {runs && waiting && <p role="status" data-testid="people-waiting-upload" className="px-1 text-[13px] text-[#4A4E55]">{waiting}</p>}
        <ul aria-label="In the room" className={LIST_CARD}>
          {!meProducer && <Person you name={myName} sub={user?.email} badge={role === 'guest' ? undefined : role} micOn={isMicOn} camOn={isCameraOn} upload={toReport(myUpload)} />}
          {people.map((p) => (
            <Person key={p.userId} name={p.userName || 'Guest'} sub={awayLine(p)} badge={p.role && p.role !== 'guest' ? p.role : undefined} micOn={p.isMicOn} camOn={p.isCameraOn} hand={p.hasRaisedHand} upload={runs ? uploads[p.userId] : undefined} cue={onCue ? () => onCue(p.userId) : undefined} menu={<>{personControls?.(p)}{menuFor(p)}</>}
              ask={guestRules && !guestRules.rules.unmute && (p.role ?? 'guest') === 'guest' ? { asked: guestRules.mayUnmute.includes(p.userId), onAsk: () => guestRules.onAskUnmute(p.userId) } : undefined} />
          ))}
        </ul>

        {(meProducer || producers.length > 0) && (
          <section aria-label="Not recorded" className="space-y-2" data-testid="people-not-recorded">
            <p className="px-1 text-[13px] font-semibold">Not recorded</p>
            <ul className={LIST_CARD}>
              {meProducer && <Person you offStage name={myName} sub="Producer · not recorded" badge="producer" micOn={false} camOn={false} />}
              {producers.map((p) => <Person key={p.userId} offStage name={p.userName || 'Producer'} sub={awayLine(p) ?? 'Producer · not recorded'} badge="producer" micOn={p.isMicOn} camOn={false} cue={onCue ? () => onCue(p.userId) : undefined} menu={menuFor(p)} />)}
            </ul>
          </section>
        )}

        {guestRules && <GuestRulesCard rules={guestRules.rules} onChange={guestRules.onChange} />}
        {extra}

        {everyone.length === 0 && (
          <div className="px-4 py-6 text-center">
            <Users className="mx-auto h-7 w-7 text-black/30" />
            <p className="mt-2 text-[14px] text-[#4A4E55]">{runs ? 'Nobody else is here yet.' : 'Waiting for others to join…'}</p>
            {runs && <button type="button" onClick={onInvite} className={`${BTN_PRIMARY_SM} mt-3`}>Invite people</button>}
          </div>
        )}
      </div>
    </Sheet>
  );
}
