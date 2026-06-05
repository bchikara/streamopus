'use client';

import { Play, Zap, Bold, Italic, Underline } from 'lucide-react';

interface ScriptEditorPanelProps {
  scriptEditorRef: React.RefObject<HTMLDivElement | null>;
  currentFontSize: number;
  onScriptChange: () => void;
  onDecreaseFontSize: () => void;
  onIncreaseFontSize: () => void;
  onApplyFormat: (command: string) => void;
  onOpenTeleprompter: () => void;
}

export function ScriptEditorPanel({
  scriptEditorRef,
  currentFontSize,
  onScriptChange,
  onDecreaseFontSize,
  onIncreaseFontSize,
  onApplyFormat,
  onOpenTeleprompter,
}: ScriptEditorPanelProps) {
  return (
    <div className="h-auto bg-gray-900/50 backdrop-blur-xl px-8 py-3 max-w-[85%] mx-auto w-full">
      <div className="flex items-center gap-2 mb-2">
        <button onClick={onDecreaseFontSize} className="px-1.5 py-0.5 text-white hover:bg-white/10 rounded text-xs font-medium" title="Decrease font size">A-</button>
        <button onClick={onIncreaseFontSize} className="px-1.5 py-0.5 text-white hover:bg-white/10 rounded text-xs font-medium" title="Increase font size">A+</button>
        <div className="w-px h-4 bg-white/20"></div>
        <button onClick={() => onApplyFormat('bold')} className="w-6 h-6 flex items-center justify-center text-white hover:bg-white/10 rounded" title="Bold">
          <Bold className="w-3 h-3" />
        </button>
        <button onClick={() => onApplyFormat('italic')} className="w-6 h-6 flex items-center justify-center text-white hover:bg-white/10 rounded" title="Italic">
          <Italic className="w-3 h-3" />
        </button>
        <button onClick={() => onApplyFormat('underline')} className="w-6 h-6 flex items-center justify-center text-white hover:bg-white/10 rounded" title="Underline">
          <Underline className="w-3 h-3" />
        </button>
        <button
          onClick={onOpenTeleprompter}
          className="flex items-center gap-2 px-3 py-1 bg-white/5 hover:bg-white/10 rounded-lg text-white transition-all ml-auto"
        >
          <Play className="w-3 h-3" />
          <span className="text-xs font-medium">Teleprompter</span>
          <Zap className="w-2.5 h-2.5 text-green-400" />
        </button>
      </div>
      <div
        ref={scriptEditorRef}
        contentEditable
        onInput={onScriptChange}
        className="w-full h-36 bg-gray-800/50 border border-white/10 rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-opus-purple-600 transition-colors overflow-y-auto"
        style={{ fontSize: `${currentFontSize}px` }}
        suppressContentEditableWarning
        data-placeholder="Start typing your script here..."
      />
    </div>
  );
}
