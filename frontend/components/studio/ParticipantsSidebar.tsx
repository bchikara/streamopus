'use client';

import { Users, Mic, MicOff, Video, VideoOff, Plus, X } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';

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
  joinRequests: Array<{ socketId: string; userId: string; userName: string; role: string }>;
  onApproveRequest: (socketId: string) => void;
  onRejectRequest: (socketId: string) => void;
  onInvite: () => void;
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
  joinRequests,
  onApproveRequest,
  onRejectRequest,
  onInvite,
}: ParticipantsSidebarProps) {
  // A reference surface: you check who's in the room *while* running it, so this
  // is a non-modal Sheet — no dimming, no focus trap stranding you away from the
  // call controls. (It used to dim the room with bg-black/30 to read a list.)
  return (
    <Sheet
      open={isOpen}
      onClose={onClose}
      side="right"
      width="w-[380px]"
      edge="right-14"
      header={
        <div className="flex flex-shrink-0 items-center justify-between border-b border-white/[0.08] px-4 py-4">
          <h2 id="cue-sheet-title" className="flex items-center gap-2 font-display text-base font-medium tracking-tight text-cue-text">
            <Users className="h-4 w-4" />
            Participants
            <span className="text-xs text-cue-muted">({participants.size + 1})</span>
          </h2>
          <div className="flex items-center gap-2">
            {isHost && (
              <button
                onClick={onInvite}
                className="rounded-cue bg-cue-lime px-3 py-1.5 text-xs font-semibold text-cue-bg transition-[filter] hover:brightness-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50"
              >
                Invite
              </button>
            )}
            <button
              onClick={onClose}
              aria-label="Close participants"
              className="rounded-cue p-1.5 text-cue-muted transition-colors hover:bg-white/[0.06] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-3 p-4">
          {/* Join Requests — host only */}
          {isHost && joinRequests.length > 0 && (
            <div className="space-y-2">
              <p className="text-cue-muted text-xs font-semibold uppercase tracking-wider mb-2">Join Requests ({joinRequests.length})</p>
              {joinRequests.map((request) => (
                <div key={request.socketId} className="p-3 rounded-cue bg-cue-lime/15 border border-cue-lime/25">
                  <div className="flex items-start gap-3 mb-3">
                    <div className="w-10 h-10 rounded-full bg-cue-lime flex items-center justify-center flex-shrink-0">
                      <span className="text-cue-bg font-bold text-sm">{request.userName?.charAt(0).toUpperCase() || 'G'}</span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-cue-text font-medium text-sm">{request.userName}</p>
                      <p className="text-cue-muted text-xs capitalize">Requesting to join</p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => onRejectRequest(request.socketId)}
                      className="flex-1 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-cue-text rounded-cue transition-all text-xs font-medium flex items-center justify-center gap-1"
                    >
                      <X className="w-3 h-3" /> Reject
                    </button>
                    <button
                      onClick={() => onApproveRequest(request.socketId)}
                      className="flex-1 px-3 py-1.5 bg-cue-lime hover:bg-cue-lime/90 text-cue-bg rounded-cue transition-all text-xs font-semibold flex items-center justify-center gap-1"
                    >
                      <Plus className="w-3 h-3" /> Accept
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Host card (You) */}
          <div>
            {joinRequests.length > 0 && (
              <p className="text-cue-muted text-xs font-semibold uppercase tracking-wider mb-2 mt-4">In Session ({participants.size + 1})</p>
            )}
            <div className="p-3 rounded-cue bg-white/5 border border-white/[0.08]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-cue-lime flex items-center justify-center">
                  <span className="text-cue-bg font-bold text-sm">{user?.name?.charAt(0).toUpperCase() || 'H'}</span>
                </div>
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <p className="text-cue-text font-medium text-sm">{user?.name || 'Host'} (You)</p>
                    <span className="px-2 py-0.5 bg-cue-lime/15 border border-cue-lime/25 rounded text-cue-lime text-[10px] font-semibold uppercase">{role}</span>
                  </div>
                  <p className="text-cue-muted text-xs">{user?.email}</p>
                </div>
                <div className="flex items-center gap-1">
                  {isMicOn ? <Mic className="w-4 h-4 text-cue-success" /> : <MicOff className="w-4 h-4 text-cue-danger" />}
                  {isCameraOn ? <Video className="w-4 h-4 text-cue-success" /> : <VideoOff className="w-4 h-4 text-cue-danger" />}
                </div>
              </div>
            </div>
          </div>

          {/* Participants list */}
          {Array.from(participants.values()).map((participant, idx) => (
            <div key={idx} className="p-3 rounded-cue bg-white/5 border border-white/[0.08]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-cue-raised flex items-center justify-center">
                  <span className="text-cue-text font-bold text-sm">{participant.userName?.charAt(0).toUpperCase() || 'G'}</span>
                </div>
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <p className="text-cue-text font-medium text-sm">{participant.userName || 'Guest'}</p>
                    {participant.role === 'host' && (
                      <span className="px-2 py-0.5 bg-cue-lime/15 border border-cue-lime/25 rounded text-cue-lime text-[10px] font-semibold">HOST</span>
                    )}
                  </div>
                  <p className="text-cue-muted text-xs capitalize">{participant.role || 'Guest'}</p>
                </div>
                <div className="flex items-center gap-1">
                  {participant.isMicOn ? <Mic className="w-4 h-4 text-cue-success" /> : <MicOff className="w-4 h-4 text-cue-danger" />}
                  {participant.isCameraOn ? <Video className="w-4 h-4 text-cue-success" /> : <VideoOff className="w-4 h-4 text-cue-danger" />}
                </div>
              </div>
            </div>
          ))}

          {/* Empty state */}
          {participants.size === 0 && (
            <div className="text-center py-8 px-4">
              <div className="w-16 h-16 mx-auto mb-3 bg-white/5 rounded-full flex items-center justify-center">
                <Users className="w-8 h-8 text-cue-faint" />
              </div>
              <p className="text-cue-muted text-sm mb-3">{isHost ? 'No participants yet' : 'Waiting for others to join...'}</p>
              {isHost && (
                <button
                  onClick={onInvite}
                  className="px-4 py-2 bg-cue-lime hover:bg-cue-lime/90 text-cue-bg text-sm font-semibold rounded-cue transition-all"
                >
                  Invite people
                </button>
              )}
            </div>
          )}
      </div>
    </Sheet>
  );
}
