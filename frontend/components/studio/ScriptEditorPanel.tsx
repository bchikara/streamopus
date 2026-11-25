'use client';

import { useEffect, useState } from 'react';
import { cleanRich, textToHtml } from '@/lib/text/cleanRich';

import { Bold, Italic, Underline, Play, X } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';

/**
 * Notes (script) for the people running the show, as a side panel like Chat,
 * so the stage never moves when they open. Saved with the show and read back
 * as a teleprompter. The text is loaded into the editor each time it opens
 * (hooks/useScriptTeleprompter.ts), so closing the panel loses nothing.
 */

interface ScriptEditorPanelProps {
  open: boolean;
  onClose: () => void;
  scriptEditorRef: React.RefObject<HTMLDivElement | null>;
  currentFontSize: number;
  onScriptChange: () => void;
  onDecreaseFontSize: () => void;
  onIncreaseFontSize: () => void;
  onApplyFormat: (command: string) => void;
  onOpenTeleprompter: () => void;
}

const TOOL = 'grid h-8 min-w-8 place-items-center rounded-full px-2 text-[13px] font-semibold text-black transition-colors hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-black';

export function ScriptEditorPanel({ open, onClose, scriptEditorRef, currentFontSize, onScriptChange, onDecreaseFontSize, onIncreaseFontSize, onApplyFormat, onOpenTeleprompter }: ScriptEditorPanelProps) {
  const [empty, setEmpty] = useState(true);
  // The saved notes are put into the editor after it mounts; read whether it holds anything.
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => setEmpty(!(scriptEditorRef.current?.textContent ?? '').trim()), 50);
    return () => window.clearTimeout(t);
  }, [open, scriptEditorRef]);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      side="right"
      width="w-[360px]"
      docked
      bodyClassName="flex min-h-0 flex-1 flex-col"
      header={
        <div className="flex flex-shrink-0 items-center justify-between border-b-[1.5px] border-black px-4 py-3.5">
          <h2 id="cue-sheet-title" className="font-tape-display text-[18px] font-medium text-black">Notes</h2>
          <button type="button" onClick={onClose} aria-label="Close notes" className="grid h-8 w-8 max-sm:h-11 max-sm:w-11 place-items-center rounded-full text-black hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-black">
            <X className="h-4 w-4" />
          </button>
        </div>
      }
    >
      <div className="flex items-center gap-0.5 border-b border-black/10 px-3 py-2" role="toolbar" aria-label="Format notes">
        <button type="button" onClick={onDecreaseFontSize} className={TOOL} title="Smaller text">A−</button>
        <button type="button" onClick={onIncreaseFontSize} className={TOOL} title="Larger text">A+</button>
        <span className="mx-1 h-4 w-px bg-black/10" aria-hidden="true" />
        <button type="button" onClick={() => onApplyFormat('bold')} className={TOOL} title="Bold" aria-label="Bold"><Bold className="h-3.5 w-3.5" /></button>
        <button type="button" onClick={() => onApplyFormat('italic')} className={TOOL} title="Italic" aria-label="Italic"><Italic className="h-3.5 w-3.5" /></button>
        <button type="button" onClick={() => onApplyFormat('underline')} className={TOOL} title="Underline" aria-label="Underline"><Underline className="h-3.5 w-3.5" /></button>
      </div>
      {/* A real placeholder element: a CSS ::before placeholder in an editable box ignored the panel's width in Chrome and ran under the side rail. */}
      <div className="relative min-h-0 flex-1">
        {empty && <p aria-hidden="true" className="pointer-events-none absolute inset-x-4 top-3 text-[#9AA0A8]" style={{ fontSize: `${currentFontSize}px` }}>Write your intro, questions or talking points. Only you and your producers see them.</p>}
        <div
          ref={scriptEditorRef}
          contentEditable
          onInput={(e) => { setEmpty(!(e.currentTarget.textContent ?? '').trim()); onScriptChange(); }}
          onPaste={(e) => {
            // Paste keeps paragraphs, lists, bold and italic, never colours or backgrounds (lib/text/cleanRich).
            e.preventDefault();
            const html = e.clipboardData.getData('text/html');
            const clean = html ? cleanRich(html) : textToHtml(e.clipboardData.getData('text/plain'));
            document.execCommand('insertHTML', false, clean);
            setEmpty(!(e.currentTarget.textContent ?? '').trim());
            onScriptChange();
          }}
          role="textbox"
          aria-multiline="true"
          aria-label="Notes"
          className="absolute inset-0 overflow-y-auto break-words px-4 py-3 text-black outline-none"
          style={{ fontSize: `${currentFontSize}px` }}
          suppressContentEditableWarning
        />
      </div>
      <div className="flex-shrink-0 border-t-[1.5px] border-black p-3">
        <button type="button" onClick={onOpenTeleprompter} className="flex w-full items-center justify-center gap-2 rounded-full bg-black py-2.5 text-[14px] font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black">
          <Play className="h-4 w-4" /> Read as a teleprompter
        </button>
      </div>
    </Sheet>
  );
}
