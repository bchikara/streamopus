'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { CARD_PICK, SEGMENT, SEGMENTED } from '../ui';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { findTools, isQuestion, toolById, toolHref, type RecordingRef, type ToolId } from '@/lib/tools/registry';
import { ToolIcon } from './ToolIcon';
import { DropFile } from './DropFile';
import { RecordingPicker } from './RecordingPicker';
import { ToolChooser } from './ToolChooser';

/**
 * Tools: every one-step tool in a calm grid with one line each (Descript's
 * grouped AI tools, Adobe Express's Quick Actions page), and a visible
 * "What do you want to do?" box, so nobody has to know ⌘K exists (GitHub's
 * command palette was hidden behind its shortcut and read as unused).
 * Picking a tool opens its one-step flow under the grid, on a new file
 * (Drop a file) or a recording you have. `?tool=` opens a tool, `?drop=1`
 * the drop zone with no tool chosen (every tool offered after the upload).
 */

export function ToolsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const asked = toolById(params.get('tool'))?.id;
  const [tool, setTool] = useState<ToolId | undefined>(asked);
  const [q, setQ] = useState('');
  const [source, setSource] = useState<'file' | 'recording'>(params.get('drop') === '1' || !asked ? 'file' : 'recording');
  const [picked, setPicked] = useState<RecordingRef | null>(null);
  const flow = useRef<HTMLElement>(null);
  const shown = findTools(q);
  const chosen = toolById(tool);
  const dropOnly = params.get('drop') === '1' && !tool;

  useEffect(() => { setTool(asked); setPicked(null); }, [asked]);
  const pick = (id: ToolId) => {
    setTool(id); setPicked(null);
    router.replace(toolHref(id), { scroll: false });
    window.setTimeout(() => flow.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 30);
  };

  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="tools" />
      <main className="mx-auto max-w-[1240px] px-5 pb-24 pt-8 sm:px-8 sm:pt-12">
        <h1 className="font-tape-display text-[clamp(2.2rem,4.4vw,3.6rem)] font-medium leading-[1] tracking-[-0.03em]">Tools</h1>
        <p className="mt-2 text-[16px] text-[#4A4E55]">One step each, on a new file or a recording you have. Results land on the recording.</p>
        <label className="mt-6 flex max-w-[560px] items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-4 py-2.5 focus-within:shadow-[0_0_0_3px_#C7F000] focus-within:outline focus-within:outline-2 focus-within:outline-offset-[3px] focus-within:outline-black">
          <Search size={17} className="text-[#6B6F76]" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="What do you want to do?" aria-label="What do you want to do?" data-testid="tools-search"
            className="w-full min-w-0 bg-transparent text-[16px] outline-none placeholder:text-[#6B6F76]" />
        </label>
        {!q && <p className="mt-2 text-[13px] text-[#6B6F76]">Try “subtitles” or “can Cue remove noise?”</p>}
        {q && isQuestion(q) && shown.length > 0 && <p className="mt-3 text-[15px]" role="status">Yes. {shown.length === 1 ? `${shown[0].label} does that.` : `These do that: ${shown.map((t) => t.label).join(', ')}.`}</p>}

        <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Tools">
          {shown.map((t) => (
            <li key={t.id}>
              <button type="button" aria-pressed={tool === t.id} data-testid={`tool-card-${t.id}`} onClick={() => pick(t.id)} className={`flex h-full w-full items-start gap-3 p-4 text-left ${CARD_PICK}`}>
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white"><ToolIcon icon={t.icon} /></span>
                <span className="min-w-0">
                  <span className="block text-[16px] font-semibold">{t.label}</span>
                  <span className="mt-0.5 block text-[14px] leading-snug text-[#4A4E55]">{t.line}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {shown.length === 0 && <p className="mt-6 text-[15px] text-[#4A4E55]">No tool for that yet. Ask us with Talk to a person in the top bar.</p>}

        {(chosen || dropOnly) && (
          <section ref={flow} aria-label={chosen ? chosen.label : 'Drop a file'} data-testid="tool-flow" className="mt-10 scroll-mt-24 rounded-[24px] bg-[#F6F7F8] p-5 sm:p-8">
            <h2 className="font-tape-display text-[26px] font-medium leading-tight">{chosen ? chosen.label : 'Drop a file'}</h2>
            {chosen && (
              <div role="radiogroup" aria-label="Use it on" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} className={`mt-4 w-fit flex-wrap ${SEGMENTED}`}>
                <button type="button" role="radio" aria-checked={source === 'file'} onClick={() => setSource('file')} className={SEGMENT}>A new file</button>
                <button type="button" role="radio" aria-checked={source === 'recording'} onClick={() => { setSource('recording'); setPicked(null); }} className={SEGMENT}>A recording</button>
              </div>
            )}
            <div className="mt-5">
              {(!chosen || source === 'file') && <DropFile key={tool ?? 'any'} only={tool} />}
              {chosen && source === 'recording' && (picked
                ? <div className="space-y-3"><p className="text-[15px]">On <strong>{picked.name}</strong>. <button type="button" onClick={() => setPicked(null)} className="underline">Pick another</button></p><ToolChooser recording={picked} only={chosen.id} /></div>
                : <RecordingPicker onPick={setPicked} />)}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
