'use client';
import { Users } from 'lucide-react';

interface InviteCardProps {
  sessionId: string;
  onClose: () => void;
  selectedRole: 'guest' | 'producer' | 'host';
  onRoleChange: (role: 'guest' | 'producer' | 'host') => void;
  copiedLink: boolean;
  onCopy: () => void;
}

export function InviteCard({
  sessionId,
  onClose,
  selectedRole,
  onRoleChange,
  copiedLink,
  onCopy,
}: InviteCardProps) {
  return (
    <div className="w-full h-full bg-white/5 backdrop-blur-xl rounded-2xl shadow-2xl flex flex-col border border-white/10 overflow-hidden relative">
      {/* Close button */}
      <button
        onClick={onClose}
        className="absolute top-3 right-3 w-8 h-8 flex items-center justify-center text-gray-500 hover:text-white transition-colors rounded-full hover:bg-white/5 z-10"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>

      <div className="p-4 md:p-6 overflow-y-auto h-full flex items-center justify-center">
        <div className="space-y-4 md:space-y-6 text-center max-w-lg w-full">
          {/* Heading */}
          <div>
            <h2 className="text-white text-2xl font-bold mb-2">Invite people</h2>
            <p className="text-gray-400 text-sm">
              Invite people to join you for a recording session.
            </p>
          </div>

          {/* Icon placeholder */}
          <div className="w-32 h-32 md:w-48 md:h-48 mx-auto bg-gradient-to-br from-opus-purple-600/20 to-opus-gold-500/20 rounded-full flex items-center justify-center">
            <Users className="w-16 h-16 md:w-24 md:h-24 text-opus-purple-400" strokeWidth={1.5} />
          </div>

          {/* Share Link Section */}
          <div className="space-y-3 text-left">
            <div className="flex items-center gap-2 text-white">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
              </svg>
              <span className="font-semibold text-sm">Share a link</span>
            </div>
            <p className="text-gray-400 text-xs">
              Copy the link below and share with others.
            </p>

            <div className="bg-white/5 backdrop-blur-xl rounded-xl p-3 border border-white/10">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={`${window.location.origin}/studio/${sessionId}?role=${selectedRole}`}
                  readOnly
                  className="flex-1 bg-transparent text-gray-300 text-xs outline-none font-mono"
                />
                <select
                  value={selectedRole}
                  onChange={(e) => onRoleChange(e.target.value as 'guest' | 'producer' | 'host')}
                  className="bg-white/5 text-white text-xs px-3 py-2 rounded-lg border border-white/10 outline-none focus:border-opus-purple-600 transition-colors backdrop-blur-xl hover:bg-white/10 cursor-pointer"
                >
                  <option value="guest">Guest</option>
                  <option value="producer">Producer</option>
                  <option value="host">Host</option>
                </select>
                <button
                  onClick={onCopy}
                  className="px-4 py-2 bg-opus-purple-600 hover:bg-opus-purple-700 text-white text-xs font-semibold rounded-lg transition-all shadow-lg shadow-opus-purple-600/20 whitespace-nowrap"
                >
                  {copiedLink ? 'Copied!' : 'Copy'}
                </button>
              </div>
            </div>
          </div>

          {/* Divider */}
          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-white/10"></div>
            </div>
            <div className="relative flex justify-center">
              <span className="px-3 bg-white/5 text-gray-500 text-xs">Or</span>
            </div>
          </div>

          {/* Invite via Email Section */}
          <div className="space-y-3 text-left">
            <div className="flex items-center gap-2 text-white">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
              </svg>
              <span className="font-semibold text-sm">Invite via email</span>
            </div>
            <p className="text-gray-400 text-xs">
              An email with instructions on how to join will be sent to all invitees.
            </p>

            <div className="bg-white/5 backdrop-blur-xl rounded-xl p-3 border border-white/10">
              <div className="flex items-center gap-2">
                <input
                  type="email"
                  placeholder="example@email.com"
                  className="flex-1 bg-white/5 text-white text-xs px-3 py-2 rounded-lg border border-white/10 outline-none focus:border-opus-purple-600 transition-colors placeholder:text-gray-500"
                />
                <select className="bg-white/5 text-white text-xs px-3 py-2 rounded-lg border border-white/10 outline-none focus:border-opus-purple-600 transition-colors backdrop-blur-xl hover:bg-white/10 cursor-pointer">
                  <option value="guest">Guest</option>
                  <option value="producer">Producer</option>
                  <option value="host">Host</option>
                </select>
                <button className="px-4 py-2 bg-opus-purple-600 hover:bg-opus-purple-700 text-white text-xs font-semibold rounded-lg transition-all shadow-lg shadow-opus-purple-600/20 whitespace-nowrap">
                  Send invite
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
