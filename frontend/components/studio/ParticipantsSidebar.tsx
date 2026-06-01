'use client';

import { Users, Mic, MicOff, Video, VideoOff, Plus, X } from 'lucide-react';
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
  if (!isOpen) return null;

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/30 backdrop-blur-sm z-40 animate-fade-in"
        onClick={onClose}
      />

      {/* Sidebar Panel */}
      <div className="fixed right-0 top-0 h-screen w-[380px] bg-[#1a1d2e]/95 backdrop-blur-xl border-l border-white/10 overflow-y-auto z-50 shadow-2xl animate-slide-in-right">
        {/* Sticky Header */}
        <div className="p-4 border-b border-white/10 sticky top-0 bg-[#1a1d2e]/60 backdrop-blur-xl z-10">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-white font-semibold flex items-center gap-2">
              <Users className="w-5 h-5" />
              Participants
              <span className="text-xs text-gray-400">({participants.size + 1})</span>
            </h3>
            <div className="flex items-center gap-2">
              {isHost && (
                <button
                  onClick={onInvite}
                  className="px-3 py-1.5 bg-opus-purple-600 hover:bg-opus-purple-700 text-white text-xs font-semibold rounded-lg transition-all"
                >
                  Invite
                </button>
              )}
              <button onClick={onClose} className="text-gray-400 hover:text-white transition-colors">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              className="flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-colors bg-white/10 text-white"
            >
              <Users className="w-4 h-4 inline mr-2" />
              People
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3">
          {/* Join Requests — host only */}
          {isHost && joinRequests.length > 0 && (
            <div className="space-y-2">
              <p className="text-gray-400 text-xs font-semibold uppercase tracking-wider mb-2">Join Requests ({joinRequests.length})</p>
              {joinRequests.map((request) => (
                <div key={request.socketId} className="p-3 rounded-lg bg-opus-purple-600/10 border border-opus-purple-600/30">
                  <div className="flex items-start gap-3 mb-3">
                    <div className="w-10 h-10 rounded-full bg-opus-gold-500 flex items-center justify-center flex-shrink-0">
                      <span className="text-white font-bold text-sm">{request.userName?.charAt(0).toUpperCase() || 'G'}</span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-white font-medium text-sm">{request.userName}</p>
                      <p className="text-gray-400 text-xs capitalize">Requesting to join</p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => onRejectRequest(request.socketId)}
                      className="flex-1 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-all text-xs font-medium flex items-center justify-center gap-1"
                    >
                      <X className="w-3 h-3" /> Reject
                    </button>
                    <button
                      onClick={() => onApproveRequest(request.socketId)}
                      className="flex-1 px-3 py-1.5 bg-white hover:bg-white/90 text-opus-purple-700 rounded-lg transition-all text-xs font-semibold flex items-center justify-center gap-1"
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
              <p className="text-gray-400 text-xs font-semibold uppercase tracking-wider mb-2 mt-4">In Session ({participants.size + 1})</p>
            )}
            <div className="p-3 rounded-lg bg-white/5 border border-white/10">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-opus-purple-600 flex items-center justify-center">
                  <span className="text-white font-bold text-sm">{user?.name?.charAt(0).toUpperCase() || 'H'}</span>
                </div>
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <p className="text-white font-medium text-sm">{user?.name || 'Host'} (You)</p>
                    <span className="px-2 py-0.5 bg-opus-purple-600/20 border border-opus-purple-600/40 rounded text-opus-purple-400 text-[10px] font-semibold uppercase">{role}</span>
                  </div>
                  <p className="text-gray-400 text-xs">{user?.email}</p>
                </div>
                <div className="flex items-center gap-1">
                  {isMicOn ? <Mic className="w-4 h-4 text-green-400" /> : <MicOff className="w-4 h-4 text-red-400" />}
                  {isCameraOn ? <Video className="w-4 h-4 text-green-400" /> : <VideoOff className="w-4 h-4 text-red-400" />}
                </div>
              </div>
            </div>
          </div>

          {/* Participants list */}
          {Array.from(participants.values()).map((participant: any, idx: number) => (
            <div key={idx} className="p-3 rounded-lg bg-white/5 border border-white/10">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-gray-600 flex items-center justify-center">
                  <span className="text-white font-bold text-sm">{participant.userName?.charAt(0).toUpperCase() || 'G'}</span>
                </div>
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <p className="text-white font-medium text-sm">{participant.userName || 'Guest'}</p>
                    {participant.role === 'host' && (
                      <span className="px-2 py-0.5 bg-opus-purple-600/20 border border-opus-purple-600/40 rounded text-opus-purple-400 text-[10px] font-semibold">HOST</span>
                    )}
                  </div>
                  <p className="text-gray-400 text-xs capitalize">{participant.role || 'Guest'}</p>
                </div>
                <div className="flex items-center gap-1">
                  {participant.isMicOn ? <Mic className="w-4 h-4 text-green-400" /> : <MicOff className="w-4 h-4 text-red-400" />}
                  {participant.isCameraOn ? <Video className="w-4 h-4 text-green-400" /> : <VideoOff className="w-4 h-4 text-red-400" />}
                </div>
              </div>
            </div>
          ))}

          {/* Empty state */}
          {participants.size === 0 && (
            <div className="text-center py-8 px-4">
              <div className="w-16 h-16 mx-auto mb-3 bg-white/5 rounded-full flex items-center justify-center">
                <Users className="w-8 h-8 text-gray-500" />
              </div>
              <p className="text-gray-400 text-sm mb-3">{isHost ? 'No participants yet' : 'Waiting for others to join...'}</p>
              {isHost && (
                <button
                  onClick={onInvite}
                  className="px-4 py-2 bg-opus-purple-600 hover:bg-opus-purple-700 text-white text-sm font-semibold rounded-lg transition-all"
                >
                  Invite people
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
