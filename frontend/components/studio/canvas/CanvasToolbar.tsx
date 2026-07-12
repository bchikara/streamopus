'use client';

import { useRouter } from 'next/navigation';
import { ArrowLeft, Zap, Info } from 'lucide-react';

export default function CanvasToolbar() {
  const router = useRouter();

  return (
    <div className="h-16 bg-cue-surface/95 backdrop-blur-xl border-b border-white/[0.08] px-6 flex items-center justify-between">
      {/* Left: Back + Title */}
      <div className="flex items-center gap-4">
        <button
          onClick={() => router.push('/dashboard')}
          className="text-cue-muted hover:text-cue-text transition-colors"
          title="Back to Dashboard"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-cue-lg bg-cue-lime flex items-center justify-center shadow-lg relative overflow-hidden">
            <Zap className="w-5 h-5 text-cue-bg relative z-10" />
          </div>
          <div>
            <h1 className="text-cue-text font-bold text-lg">Canvas POC</h1>
            <p className="text-cue-muted text-xs">Professional Video Layout Builder</p>
          </div>
        </div>
      </div>

      {/* Center: POC Badge */}
      <div className="flex items-center gap-2 px-4 py-2 bg-cue-lime/15 rounded-full border border-cue-lime/25">
        <div className="w-2 h-2 bg-cue-lime rounded-full animate-pulse"></div>
        <span className="text-cue-text font-semibold text-sm">Proof of Concept</span>
      </div>

      {/* Right: Info */}
      <div className="flex items-center gap-3">
        <div className="hidden md:flex items-center gap-2 text-cue-muted text-sm">
          <Info className="w-4 h-4" />
          <span>Drag • Resize • Customize</span>
        </div>
      </div>
    </div>
  );
}
