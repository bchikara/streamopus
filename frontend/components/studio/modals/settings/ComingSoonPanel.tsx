'use client';

import { Zap } from 'lucide-react';

interface ComingSoonPanelProps {
  tabLabel: string;
}

export function ComingSoonPanel({ tabLabel }: ComingSoonPanelProps) {
  return (
    <div className="flex flex-col items-center justify-center h-full text-center">
      <div className="w-20 h-20 bg-opus-purple-600/10 border border-opus-purple-600/20 rounded-full flex items-center justify-center mb-4">
        <Zap className="w-10 h-10 text-opus-purple-600" />
      </div>
      <h3 className="text-xl font-bold text-white mb-2">Coming Soon</h3>
      <p className="text-gray-400 max-w-md">
        We&apos;re working on advanced {tabLabel.toLowerCase()} settings. Stay tuned!
      </p>
    </div>
  );
}
