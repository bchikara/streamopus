'use client';

import { useRouter } from 'next/navigation';
import { ArrowLeft, Zap, Info } from 'lucide-react';

export default function CanvasToolbar() {
  const router = useRouter();

  return (
    <div className="h-16 bg-[#1a1d2e]/95 backdrop-blur-xl border-b border-white/10 px-6 flex items-center justify-between">
      {/* Left: Back + Title */}
      <div className="flex items-center gap-4">
        <button
          onClick={() => router.push('/dashboard')}
          className="text-gray-400 hover:text-white transition-colors"
          title="Back to Dashboard"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center shadow-lg relative overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-br from-white/20 to-transparent" />
            <Zap className="w-5 h-5 text-white relative z-10" />
          </div>
          <div>
            <h1 className="text-white font-bold text-lg">Canvas POC</h1>
            <p className="text-gray-400 text-xs">Professional Video Layout Builder</p>
          </div>
        </div>
      </div>

      {/* Center: POC Badge */}
      <div className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-opus-purple-600/20 to-opus-gold-500/20 rounded-full border border-opus-purple-600/30">
        <div className="w-2 h-2 bg-opus-purple-400 rounded-full animate-pulse"></div>
        <span className="text-white font-semibold text-sm">Proof of Concept</span>
      </div>

      {/* Right: Info */}
      <div className="flex items-center gap-3">
        <div className="hidden md:flex items-center gap-2 text-gray-400 text-sm">
          <Info className="w-4 h-4" />
          <span>Drag • Resize • Customize</span>
        </div>
      </div>
    </div>
  );
}
