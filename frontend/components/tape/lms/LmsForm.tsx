'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, INPUT, SEGMENT, SEGMENTED } from '../ui';
import { extrasLine, makeBlock, modeHint, readPercent, VERSION_LABEL, type HostingMode, type LmsChoice, type LmsOptions, type ScormVersion } from '@/lib/lms/view';

/**
 * The few choices of an LMS package, Articulate's publish dialog cut to what a
 * video needs: the standard (1.2 first: every LMS reads it), where the video
 * lives (inside the zip, or streamed from Cue with the trade-off said under
 * it, Wistia and Vimeo's model), and when it counts as completed. A choice the
 * server refuses stays visible, greyed, with its reason in place.
 */

const CARD = `flex w-full items-start gap-2.5 rounded-[14px] border-[1.5px] px-3 py-2.5 text-left text-[13px] leading-snug ${FOCUS}`;

function ModeChoice({ mode, o, chosen, onPick }: { mode: HostingMode; o: LmsOptions; chosen: boolean; onPick: () => void }) {
  const v = mode === 'embedded' ? o.embedded : o.streamed;
  const warning = mode === 'embedded' && v.ok ? o.embedded.warning : null;
  return (
    <button type="button" role="radio" aria-checked={chosen} disabled={!v.ok} onClick={onPick} data-testid={`lms-mode-${mode}`}
      className={`${CARD} ${chosen ? 'border-black bg-white' : 'border-[#E3E5E8] bg-white hover:border-black'} disabled:cursor-not-allowed disabled:opacity-60`}>
      <span aria-hidden className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border-[1.5px] border-black ${chosen ? 'bg-black' : ''}`}>{chosen && <span className="h-1.5 w-1.5 rounded-full bg-white" />}</span>
      <span className="min-w-0">
        <span className="block font-semibold">{mode === 'embedded' ? 'Put the video inside' : 'Stream it from Cue'}</span>
        <span className="block text-[#4A4E55]">{v.ok ? modeHint(mode, o) : v.why}</span>
        {warning && <span className="mt-1 block font-medium text-[#2B2E33]">{warning}</span>}
      </span>
    </button>
  );
}

export function LmsForm({ o, onMake }: { o: LmsOptions; onMake: (c: LmsChoice) => Promise<string> }) {
  const [c, setC] = useState<LmsChoice>({ ...o.defaults, quiz: o.quizQuestions > 0 });
  const [percent, setPercent] = useState(String(o.defaults.passPercent));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const pass = readPercent(percent);
  const block = makeBlock(o, c);
  const make = async () => {
    if (pass === null) return;
    setBusy(true);
    setProblem(await onMake({ ...c, passPercent: pass }));
    setBusy(false);
  };
  if (!o.plan.ok) {
    return (
      <p data-testid="lms-plan" className="flex flex-wrap items-center gap-2 rounded-[14px] bg-[#F6F7F8] px-3 py-2.5 text-[13px]">
        <span className="min-w-0 flex-1">{o.plan.why}</span>
        <Link href="/pricing" className={`${BTN_SECONDARY} px-3 py-1 text-[13px]`}>See plans</Link>
      </p>
    );
  }
  if (o.blocked) return <p role="note" className="rounded-[14px] bg-[#F6F7F8] px-3 py-2.5 text-[13px]">{o.blocked}</p>;
  return (
    <div className="space-y-3 text-[13px]" data-testid="lms-form">
      <div className="space-y-1">
        <p className="font-semibold">Standard</p>
        <div role="radiogroup" aria-label="SCORM version" className={`${SEGMENTED} w-fit`}>
          {(['scorm12', 'scorm2004'] as ScormVersion[]).map((v) => (
            <button key={v} type="button" role="radio" aria-checked={c.version === v} data-testid={`lms-version-${v}`} onClick={() => setC({ ...c, version: v })} className={`${SEGMENT} px-3 py-1 text-[13px]`}>{VERSION_LABEL[v]}</button>
          ))}
        </div>
        <p className="text-[#4A4E55]">{c.version === 'scorm12' ? 'Works in almost every LMS. Choose 2004 if yours asks for it.' : 'For LMSs that want SCORM 2004 (4th edition).'}</p>
      </div>
      <div role="radiogroup" aria-label="Where the video lives" className="space-y-1.5">
        <p className="font-semibold">Video</p>
        <ModeChoice mode="embedded" o={o} chosen={c.mode === 'embedded'} onPick={() => setC({ ...c, mode: 'embedded' })} />
        <ModeChoice mode="streamed" o={o} chosen={c.mode === 'streamed'} onPick={() => setC({ ...c, mode: 'streamed' })} />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block"><span className="mb-1 block font-semibold">Completed when watched</span>
          <span className="flex items-center gap-1.5">
            <input data-testid="lms-percent" inputMode="numeric" value={percent} onChange={(e) => setPercent(e.target.value)} aria-invalid={pass === null} className={`${INPUT} max-w-[84px] py-1.5`} /> %
          </span>
        </label>
        {c.mode === 'streamed' && (
          <label className="block"><span className="mb-1 block font-semibold">Link works for</span>
            <select value={c.streamDays} onChange={(e) => setC({ ...c, streamDays: Number(e.target.value) })} className={`${INPUT} max-w-[130px] py-1.5`}>
              {o.streamDays.map((d) => <option key={d} value={d}>{d === 365 ? '1 year' : `${d} days`}</option>)}
            </select>
          </label>
        )}
      </div>
      {pass === null && <p role="alert" className="font-medium text-[#C42A14]">Type a whole percent from 10 to 100.</p>}
      {o.quizQuestions > 0 && (
        <label className="flex items-center gap-2"><input type="checkbox" checked={c.quiz} onChange={(e) => setC({ ...c, quiz: e.target.checked })} className="h-4 w-4 accent-black" /> Add the webinar&apos;s quiz ({o.quizQuestions} {o.quizQuestions === 1 ? 'question' : 'questions'}, scored to the LMS)</label>
      )}
      <p className="text-[#4A4E55]">{extrasLine(o)}</p>
      <div className="flex items-center justify-end gap-2">
        {block && <p className="mr-auto text-[#4A4E55]">{block}</p>}
        <button type="button" data-testid="lms-make" disabled={busy || pass === null || Boolean(block)} onClick={() => void make()} className={BTN_PRIMARY_SM}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Make package</button>
      </div>
      {problem && <p role="alert" className="font-medium text-[#C42A14]">{problem}</p>}
    </div>
  );
}
