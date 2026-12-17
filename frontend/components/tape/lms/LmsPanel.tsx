'use client';

import { useCallback, useEffect, useState } from 'react';
import { BTN_SECONDARY, LIST_CARD } from '../ui';
import { lmsOptions, lmsPackages, makePackage, type LmsSourceRef } from '@/lib/lms/api';
import { isWorking, type LmsChoice, type LmsOptions, type LmsPackage } from '@/lib/lms/view';
import { LmsForm } from './LmsForm';
import { LmsPackageRow } from './LmsPackageRow';

/**
 * Export for LMS (adv-scorm-lms), opened in place under the video it packages
 * (an export row, a webinar replay), never as a modal: like Vimeo's and
 * Wistia's "LMS / SCORM" panels it sits next to the file it is about, the
 * choices above, the packages made below with their state. Making one is a
 * background job like any export: the row shows it, and the panel can close.
 */

const POLL_MS = 2500;

export function LmsPanel({ source, className = '' }: { source: LmsSourceRef; className?: string }) {
  const [o, setO] = useState<LmsOptions | null>(null);
  const [loadProblem, setLoadProblem] = useState('');
  const [list, setList] = useState<LmsPackage[] | null>(null);
  const key = 'export' in source ? `e:${source.export}` : `w:${source.webinar}`;

  const load = useCallback(async () => {
    const [opts, pkgs] = await Promise.all([lmsOptions(source), lmsPackages(source)]);
    if ('message' in opts) setLoadProblem(opts.message); else { setO(opts); setLoadProblem(''); }
    if (pkgs) setList(pkgs);
    // The source is named by `key`; the object itself is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => { void load(); }, [load]);

  const working = Boolean(list?.some(isWorking));
  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => { void lmsPackages(source).then((p) => { if (p) setList(p); }); }, POLL_MS);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [working, key]);

  const make = async (c: LmsChoice): Promise<string> => {
    const r = await makePackage(source, c);
    if (!r.ok) return r.message;
    setList((prev) => [r.pkg, ...(prev ?? [])]);
    return '';
  };

  return (
    <section data-testid="lms-panel" aria-label="Export for LMS" className={`space-y-3 rounded-[16px] border-[1.5px] border-black bg-white p-3.5 ${className}`}>
      <div>
        <h4 className="text-[14px] font-semibold">Export for LMS</h4>
        <p className="text-[13px] leading-snug text-[#4A4E55]">A SCORM course your LMS (Moodle, Canvas, TalentLMS, Docebo...) imports. It reports each learner&apos;s progress and marks them complete.</p>
      </div>
      {loadProblem && (
        <div className="flex flex-wrap items-center gap-2 rounded-[14px] bg-[#F6F7F8] px-3 py-2.5 text-[13px]">
          <p role="alert" className="min-w-0 flex-1">{loadProblem}</p>
          <button type="button" onClick={() => void load()} className={`${BTN_SECONDARY} px-3 py-1 text-[13px]`}>Try again</button>
        </div>
      )}
      {!o && !loadProblem && <div className="h-24 animate-pulse rounded-[14px] bg-[#F6F7F8]" aria-busy="true" aria-label="Loading the LMS options" />}
      {o && <LmsForm key={key} o={o} onMake={make} />}
      {list && list.length > 0 && (
        <ul aria-label="LMS packages" className={LIST_CARD}>
          {list.map((p) => (
            <LmsPackageRow key={p.id} p={p} onChange={(n) => setList((prev) => (prev ?? []).map((x) => (x.id === n.id ? n : x)))} onGone={(id) => setList((prev) => (prev ?? []).filter((x) => x.id !== id))} />
          ))}
        </ul>
      )}
    </section>
  );
}
