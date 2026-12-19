'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Socket } from 'socket.io-client';
import type { Layer } from '@/lib/stage/scene';
import { CODE_LANGS, LANG_LABEL, LIVE_LIMITS, cleanCode, cleanLines, codeOf, selectionLines, type CodeLang } from '@/lib/stage/liveSources';
import { Segments } from '@/components/tape/Segments';
import { BTN_SECONDARY, FOCUS } from '@/components/tape/ui';
import { useLiveSource } from './useLiveSource';
import { DeskFrame } from './DeskFrame';

/**
 * The presenter's code desk (VS Code Live Share's host editor, Carbon's
 * controls): type or paste, pick the language, theme and size, and point at
 * lines, either typed ("3-5") or from the text selected in the editor. Every
 * change goes live to the studio and the stream within a fifth of a second.
 * Docked over the stage's corner, never modal: the presenter keeps seeing the
 * program while typing.
 */

const SMALL = `${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`;
const SEL = `w-full rounded-[10px] border-[1.5px] border-black bg-white px-2 py-1.5 text-[13px] outline-none ${FOCUS}`;

export function CodeDesk({ layer, socket, sessionId, onClose }: { layer: Layer; socket: Socket | null; sessionId: string; onClose: () => void }) {
  const server = codeOf(layer.props);
  const { send, state } = useLiveSource(socket, sessionId, layer.id, 200);
  const [text, setText] = useState(server.code);
  const [lines, setLines] = useState(server.lines);
  const area = useRef<HTMLTextAreaElement>(null);
  const editing = useRef(false);

  // Someone else changed it (another producer, a presenter) while this desk is not being typed in: show theirs.
  useEffect(() => { if (!editing.current) setText(server.code); }, [server.code]);
  useEffect(() => { setLines(server.lines); }, [server.lines]);

  const type = (v: string) => { const clean = cleanCode(v); setText(clean); send({ kind: 'code', text: clean }); };
  const point = (spec: string) => { setLines(spec); send({ kind: 'code', lines: spec }); };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab' || e.shiftKey) return;
    e.preventDefault();
    const el = e.currentTarget;
    const at = el.selectionStart;
    type(`${text.slice(0, at)}  ${text.slice(el.selectionEnd)}`);
    // timer-ok: one frame to put the caret back after React writes the value; nothing to clear.
    requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = at + 2; });
  };
  const fromSelection = () => {
    const el = area.current;
    if (el) point(selectionLines(text, el.selectionStart, el.selectionEnd));
  };
  const size = (d: number) => send({ kind: 'code', size: Math.round(Math.min(LIVE_LIMITS.sizeMax, Math.max(LIVE_LIMITS.sizeMin, server.size + d)) * 10) / 10 });

  return (
    <DeskFrame title={layer.name} state={state} onClose={onClose} testId="code-desk">
      <textarea
        ref={area} aria-label="Code" spellCheck={false} autoCapitalize="off" autoCorrect="off" value={text} maxLength={LIVE_LIMITS.codeChars}
        onChange={(e) => type(e.target.value)} onKeyDown={onKey}
        onFocus={() => { editing.current = true; }} onBlur={() => { editing.current = false; }}
        className={`h-44 w-full resize-y rounded-[12px] border-[1.5px] border-black bg-[#111317] p-2.5 font-mono text-[13px] leading-[1.5] text-[#E8EAED] outline-none ${FOCUS}`}
      />
      <div className="grid grid-cols-2 gap-2">
        <label className="text-[12px] text-[#4A4E55]">Language
          <select aria-label="Language" value={server.lang} onChange={(e) => send({ kind: 'code', lang: e.target.value as CodeLang })} className={`${SEL} mt-0.5`}>
            {CODE_LANGS.map((l) => <option key={l} value={l}>{LANG_LABEL[l]}</option>)}
          </select>
        </label>
        <div className="text-[12px] text-[#4A4E55]">Text size
          <div className="mt-0.5 flex gap-1">
            <button type="button" aria-label="Smaller text" onClick={() => size(-0.2)} className={`${SMALL} flex-1`}>A−</button>
            <button type="button" aria-label="Bigger text" onClick={() => size(0.2)} className={`${SMALL} flex-1`}>A+</button>
          </div>
        </div>
      </div>
      <Segments label="Theme" value={server.theme} options={[{ id: 'dark', label: 'Dark' }, { id: 'light', label: 'Light' }]} onPick={(v) => send({ kind: 'code', theme: v })} />
      <div className="flex items-end gap-1.5">
        <label className="min-w-0 flex-1 text-[12px] text-[#4A4E55]">Point at lines
          <input aria-label="Point at lines" placeholder="3-5, 9" value={lines} onChange={(e) => setLines(e.target.value)}
            onBlur={() => lines !== server.lines && point(cleanLines(lines))} onKeyDown={(e) => e.key === 'Enter' && point(cleanLines(lines))} className={`${SEL} mt-0.5`} />
        </label>
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={fromSelection} className={SMALL}>Selected lines</button>
        {server.lines && <button type="button" onClick={() => point('')} className={SMALL}>Clear</button>}
      </div>
    </DeskFrame>
  );
}
