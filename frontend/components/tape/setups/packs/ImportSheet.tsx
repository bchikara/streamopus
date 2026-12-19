'use client';

import { Loader2, ShieldCheck } from 'lucide-react';
import { packById } from '@/lib/packs';
import { SCAN_LINE, type PendingImport } from '@/lib/packs/imported';
import { BTN_PRIMARY, BTN_SECONDARY, LIST_CARD } from '../../ui';

/**
 * The scan before an import is added (docs/THEME_PACKS.md 7.5). Pattern:
 * Chrome's "Add extension" review and Figma's plugin install: say what the
 * thing contains and what it will be allowed to do, then one explicit "Add".
 * Import is never one click. Findings are one calm line each with the file
 * name (Vercel's build log style); they are notes, not errors, because the
 * sandbox blocks what they describe. Red is kept for a refused pack.
 */

const MB = 1024 * 1024;
const size = (b: number) => (b >= MB ? `${(b / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export function ScanSheet({ pending, busy, onAdd, onCancel }: { pending: PendingImport; busy: boolean; onAdd: () => void; onCancel: () => void }) {
  const s = pending.scan;
  const slots = pending.manifest.build ? pending.manifest.build.scenes.length : Object.keys(pending.manifest.slots).length;
  const look = pending.manifest.look ? packById(pending.manifest.look.base)?.name ?? 'a Cue pack' : null;
  return (
    <section aria-labelledby="scan-title" className="rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000]">
      <h3 id="scan-title" className="font-tape-display text-[24px] font-medium leading-tight">
        {pending.newVersionOf ? `${pending.manifest.name} ${pending.version}: a new version` : pending.manifest.name}
      </h3>
      {look ? (
        <p className="mt-1 text-[15px] text-[#4A4E55]" data-scan-summary>A look made from {look}: its colours, fonts and words. No files.</p>
      ) : (
        <p className="mt-1 text-[15px] text-[#4A4E55]" data-scan-summary>
          {s.files} files, {size(s.bytes)}. {slots} {slots === 1 ? 'scene' : 'scenes'}{pending.manifest.stinger || pending.manifest.build ? ' and a stinger' : ''}. Fonts: {s.counts.font}. Pictures: {s.counts.image}.
        </p>
      )}
      <p className="mt-3 flex items-start gap-2 text-[15px]"><ShieldCheck size={18} className="mt-0.5 shrink-0" aria-hidden /> {look ? 'No code: Cue draws it with its own pack.' : pending.manifest.build ? 'No code: made in Cue, drawn with Cue\'s own layers and its pictures and videos.' : 'Code: runs isolated, with no internet and no access to your account.'} Private to this workspace.</p>
      {s.webgl && <p className="mt-2 text-[14px] text-[#4A4E55]">Uses 3D graphics (WebGL). If the stream server cannot keep up, Cue shows the pack&apos;s still picture instead.</p>}
      {s.warnings.length > 0 && (
        <ul className={`mt-4 ${LIST_CARD}`} aria-label="What the scan found">
          {s.warnings.slice(0, 12).map((w, i) => (
            <li key={`${w.file}-${w.line}-${i}`} className="px-4 py-2.5 text-[14px]"><span className="font-semibold">{w.file}</span> line {w.line} {SCAN_LINE[w.what]}.</li>
          ))}
          {s.warnings.length > 12 && <li className="px-4 py-2.5 text-[14px] text-[#4A4E55]">{s.warnings.length - 12} more like these.</li>}
        </ul>
      )}
      {s.dropped.length > 0 && (
        <details className="mt-3 text-[14px] text-[#4A4E55]">
          <summary className="cursor-pointer font-medium text-black">Left out: {s.dropped.length} {s.dropped.length === 1 ? 'file' : 'files'} Cue does not use</summary>
          <ul className="mt-1.5 list-disc pl-5">{s.dropped.slice(0, 20).map((d) => <li key={d}>{d}</li>)}</ul>
        </details>
      )}
      {pending.manifest.legal && <p className="mt-3 text-[12px] leading-relaxed text-[#6B6F76]">{pending.manifest.legal}</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onCancel} disabled={busy} className={BTN_SECONDARY}>Cancel</button>
        <button type="button" onClick={onAdd} disabled={busy} className={BTN_PRIMARY}>{busy ? <><Loader2 size={16} className="animate-spin" aria-hidden /> Adding</> : 'Add to my themes'}</button>
      </div>
    </section>
  );
}

/** A refused pack: the one-line reason and, when there are several, each problem with its file. */
export function Refused({ message, problems, onRetry }: { message: string; problems: string[]; onRetry: () => void }) {
  return (
    <section role="alert" aria-label="This pack can't be added" className="rounded-[20px] border-2 border-[#FF3B1F] bg-[#FFF1EE] p-5">
      <p className="text-[15px] font-semibold text-[#7A1A0B]" data-import-error>{message}</p>
      {problems.length > 1 && <ul className="mt-2 list-disc pl-5 text-[14px] text-[#7A1A0B]">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      <button type="button" onClick={onRetry} className={`${BTN_SECONDARY} mt-4`}>Choose another</button>
    </section>
  );
}

export function Checking({ name }: { name: string }) {
  return (
    <p role="status" className="flex items-center gap-2 rounded-[20px] bg-[#F6F7F8] px-5 py-4 text-[15px]">
      <Loader2 size={16} className="animate-spin" aria-hidden /> Checking {name}: every file, its type and its code.
    </p>
  );
}
