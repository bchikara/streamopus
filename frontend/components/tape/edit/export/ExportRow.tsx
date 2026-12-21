'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AudioLines, Clapperboard, Download, Film, Image as ImageIcon, ListOrdered, Loader2, Repeat, Trash2, Users } from 'lucide-react';
import { youtubeProblems, youtubeText, YT_MIN_LENGTH_SEC } from '@/lib/edit/chapters';
import { choiceOf, clock, filesByPerson, isActive, isStale, loudnessNote, loudnessText, percent, settingsText, sizeText, skippedText, statusText, type ExportView, type SavedEdit } from '@/lib/edit/exports';
import { downloadLinks, saveChaptersJson } from '@/lib/edit/exportsApi';
import { FOCUS } from '../../ui';
import type { Exports } from './useExports';
import { TimelineFiles } from './TimelineFiles';
import { ApprovalBadge } from '../../approvals/ApprovalBadge';
import { ApprovalPanel } from '../../approvals/ApprovalPanel';
import type { ApprovalStatus } from '@/lib/approvals/api';
import { LmsPanel } from '../../lms/LmsPanel';

/**
 * One export. GitHub Actions' and Vercel's job rows: the state lives on the
 * row it belongs to, in words, with the one action that state allows
 * (Cancel, Download, Try again). The bar shows the server's real progress
 * and never moves by itself. A failure gives the server's plain reason; red
 * is used for that and nothing else. A file that could not be made as loud
 * as asked says so in a calm line (it is not a failure).
 */

const SMALL = `inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium hover:bg-[#F6F7F8] disabled:opacity-50 ${FOCUS}`;
const MAIN = `inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full border-2 border-black bg-[#C7F000] px-3 py-1 text-[13px] font-semibold disabled:opacity-60 ${FOCUS}`;
const ICON_BTN = `grid h-8 w-8 shrink-0 place-items-center rounded-full text-[#4A4E55] hover:bg-[#F1F2F4] hover:text-black disabled:opacity-40 ${FOCUS}`;
const ICONS = { video: Film, audio: AudioLines, tracks: Users, still: ImageIcon, gif: Repeat, timeline: Clapperboard };

/**
 * The chapters written into the file, three ways out: inside the file itself (ID3 CHAP in an MP3,
 * chapter atoms in M4A/MP4), "0:00 Title" lines for a YouTube description or show notes, and a
 * Podcasting 2.0 chapters file (application/json+chapters) for a host's <podcast:chapters> tag.
 * Patterns borrowed: Descript and Riverside offer chapters as copyable timestamps next to the
 * download; Hindenburg and Auphonic export the JSON file beside the MP3. The YouTube checks are the
 * editor's (lib/edit/chapters.ts youtubeProblems), on the file's own times.
 */
function FileChapters({ e, chapters }: { e: ExportView; chapters: NonNullable<ExportView['chapters']> }) {
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const list = chapters.map((c) => ({ edited: c.start, title: c.title }));
  const checks = youtubeProblems(list, e.durationSec ?? (chapters.at(-1)?.start ?? 0) + YT_MIN_LENGTH_SEC).filter((p) => p.level === 'block');
  const copy = async () => {
    try { await navigator.clipboard.writeText(youtubeText(list)); setSaid('Copied'); } catch { setSaid('Could not copy'); }
  };
  const json = async () => { setSaving(true); setProblem(await saveChaptersJson(e.id, e.files?.[0]?.name ?? e.name)); setSaving(false); };
  return (
    <div data-testid="export-chapters-out" className="mt-1.5 text-[12px] leading-snug text-[#4A4E55]">
      <p className="flex flex-wrap items-center gap-1.5">
        <span className="mr-auto min-w-0">{chapters.length} chapters are in the file.</span>
        <button type="button" data-testid="export-copy-chapters" onClick={() => void copy()} className={SMALL}><ListOrdered size={13} aria-hidden /> {said || 'Copy as timestamps'}</button>
        <button type="button" data-testid="export-chapters-json" onClick={() => void json()} disabled={saving} title="Podcasting 2.0 chapters file (JSON) for your podcast host" className={SMALL}>
          {saving ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Download size={13} aria-hidden />} Chapters JSON
        </button>
      </p>
      {checks.length > 0 && <ul data-testid="export-youtube-checks" aria-label="YouTube checks" className="mt-1 space-y-0.5">{checks.map((p) => <li key={p.text}>{p.text}</li>)}</ul>}
      {problem && <p role="alert" className="mt-1 font-medium text-[#C42A14]">{problem}</p>}
    </div>
  );
}
const made = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Asks for a fresh link and hands the file to the browser. Returns what went wrong, or ''. */
async function save(exportId: string, index: number): Promise<string> {
  const r = await downloadLinks(exportId);
  if ('message' in r) return r.message;
  const file = r.files[index] ?? r.files[0];
  const a = document.createElement('a');
  a.href = file.url;
  a.download = file.name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  return '';
}

function Bar({ e }: { e: ExportView }) {
  const pct = e.status === 'queued' ? 0 : percent(e.progress);
  return (
    <div role="progressbar" data-testid="export-bar" aria-label={`${settingsText(e)} export`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={statusText(e)} className="mt-2 h-2.5 overflow-hidden rounded-full border-[1.5px] border-black bg-white">
      <div className="h-full bg-[#C7F000] transition-[width] duration-500 ease-out" style={{ width: `${pct}%` }} />
    </div>
  );
}

function Files({ e, people, busy, onSave }: { e: ExportView; people: Array<{ id: string; name: string }>; busy: number; onSave: (index: number) => void }) {
  return (
    <ul aria-label="Files, one per person" className="mt-2 tape-list divide-y divide-[#E3E5E8] rounded-[12px] border border-[#E3E5E8]">
      {filesByPerson(e.files ?? [], people).flatMap((g) => g.files.map((f) => (
        <li key={f.index} data-testid="export-file" className="flex items-center gap-2 px-2.5 py-1.5 text-[13px]">
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{g.person}{/ screen\.[a-z0-9]+$/i.test(f.name) ? ' (screen)' : ''}</span>
            <span className="block truncate text-[12px] text-[#6B6F76]" title={f.name}>{f.name} · {sizeText(f.sizeBytes)}</span>
          </span>
          <button type="button" onClick={() => onSave(f.index)} disabled={busy >= 0} aria-label={`Download ${f.name}`} className={SMALL}>
            {busy === f.index ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Download size={13} aria-hidden />} Download
          </button>
        </li>
      )))}
    </ul>
  );
}

/** Files made next to the main one (captions as SRT and VTT), each downloaded on its own. */
function SideFiles({ e, busy, onSave }: { e: ExportView; busy: number; onSave: (index: number) => void }) {
  return (
    <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] leading-snug text-[#4A4E55]">
      <span className="mr-auto">Captions files next to it:</span>
      {(e.files ?? []).slice(1).map((f, k) => (
        <button key={f.name} type="button" data-testid="export-side-file" onClick={() => onSave(k + 1)} disabled={busy >= 0} aria-label={`Download ${f.name}`} title={f.name} className={SMALL}>
          {busy === k + 1 ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Download size={13} aria-hidden />} {(f.name.split('.').pop() ?? '').toUpperCase()}
        </button>
      ))}
    </p>
  );
}

interface RowProps { e: ExportView; saved: SavedEdit | null; people: Array<{ id: string; name: string }>; exports: Exports }

export function ExportRow({ e, saved, people, exports }: RowProps) {
  const [busy, setBusy] = useState<'' | 'cancel' | 'delete' | 'again'>('');
  const [saving, setSaving] = useState(-1);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState('');
  const [approval, setApproval] = useState<ApprovalStatus>(e.approval ?? 'draft');
  const [reviewing, setReviewing] = useState(false);
  const [lms, setLms] = useState(false);
  // Export for LMS takes a finished H.264 MP4 (backend services/lms/source.ts).
  const lmsReady = e.status === 'ready' && e.kind === 'video' && e.format === 'mp4' && (e.codec ?? 'h264') === 'h264';
  const locked = approval === 'approved';
  const Icon = ICONS[e.kind];
  const active = isActive(e.status);
  const stale = isStale(e, saved);
  const label = settingsText(e);

  const download = async (index: number) => { setSaving(index); setProblem(await save(e.id, index)); setSaving(-1); };
  const again = async () => { setBusy('again'); setProblem((await exports.start(choiceOf(e))) ?? ''); setBusy(''); };
  const cancel = async () => { setBusy('cancel'); setProblem((await exports.cancel(e.id)) ? '' : 'It could not be cancelled. Try again.'); setBusy(''); };
  const remove = async () => { setBusy('delete'); if (!(await exports.remove(e.id))) { setProblem('It could not be deleted. Try again.'); setBusy(''); setAsking(false); } };
  const facts = [e.durationSec !== undefined ? clock(e.durationSec) : '', e.sizeBytes !== undefined ? sizeText(e.sizeBytes) : '', loudnessText(e.loudness), made(e.readyAt ?? e.createdAt)].filter(Boolean);

  if (asking) {
    return (
      <li className="px-3.5 py-3">
        <div role="alertdialog" aria-label={`Delete the ${label} export`} className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="min-w-0 flex-1">Delete this export{e.status === 'ready' ? ' and its files' : ''}? The edit stays.</span>
          <button type="button" autoFocus onClick={() => void remove()} disabled={busy === 'delete'} className={`rounded-full border-[1.5px] border-black bg-[#FF3B1F] px-3 py-1 font-semibold text-black ${FOCUS}`}>Delete</button>
          <button type="button" onClick={() => setAsking(false)} className={SMALL}>Keep</button>
        </div>
      </li>
    );
  }
  return (
    <li data-testid="export-row" data-status={e.status} data-kind={e.kind} data-export={e.id} className="px-3.5 py-3">
      <div className="flex items-center gap-2">
        <Icon size={16} className="shrink-0" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-center gap-1.5"><span className="truncate text-[14px] font-semibold">{label}</span>{e.status === 'ready' && <ApprovalBadge status={approval} hideDraft />}</p>
          <p data-testid="export-status" className={`text-[13px] leading-snug ${e.status === 'error' ? 'font-medium text-[#C42A14]' : 'text-[#4A4E55]'}`}>{statusText(e)}{e.status === 'ready' && facts.length > 0 && <span className="tabular-nums"> · {facts.join(' · ')}</span>}</p>
        </div>
        {active && <button type="button" onClick={() => void cancel()} disabled={busy === 'cancel'} className={SMALL}>{busy === 'cancel' && <Loader2 size={13} className="animate-spin" aria-hidden />} Cancel</button>}
        {e.status === 'ready' && e.kind !== 'tracks' && (
          <button type="button" data-testid="export-download" onClick={() => void download(0)} disabled={saving >= 0} aria-label={`Download ${e.files?.[0]?.name ?? label}`} title={e.files?.[0]?.name} className={MAIN}>
            {saving >= 0 ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Download size={13} aria-hidden />} Download
          </button>
        )}
        {e.status === 'ready' && (e.kind === 'video' || e.kind === 'audio') && (
          <Link href={`/dashboard/thumbnail/${e.kind === 'audio' ? 'episode' : 'export'}/${e.id}`} data-testid="export-thumbnail" target="_blank" rel="noopener" aria-label={e.kind === 'audio' ? 'Episode image' : 'Thumbnail'} title={e.kind === 'audio' ? 'Episode image' : 'Thumbnail'} className={ICON_BTN}><ImageIcon size={14} aria-hidden /></Link>
        )}
        {(e.status === 'error' || e.status === 'cancelled') && <button type="button" onClick={() => void again()} disabled={busy === 'again'} className={SMALL}>{busy === 'again' && <Loader2 size={13} className="animate-spin" aria-hidden />} {e.status === 'error' ? 'Try again' : 'Export again'}</button>}
        {e.status === 'ready' && <button type="button" onClick={() => setReviewing((v) => !v)} aria-expanded={reviewing} data-testid="export-approval-toggle" className={SMALL}>Approval</button>}
        {!active && !locked && <button type="button" onClick={() => setAsking(true)} aria-label={`Delete the ${label} export`} title="Delete" className={ICON_BTN}><Trash2 size={14} aria-hidden /></button>}
      </div>
      {active && <Bar e={e} />}
      {e.status === 'ready' && reviewing && <ApprovalPanel kind="export" id={e.id} onStatus={setApproval} className="mt-2" />}
      {lmsReady && (
        <p className="mt-1.5 flex items-center gap-1.5 text-[12px] leading-snug text-[#4A4E55]">
          <span className="mr-auto min-w-0">A course for your LMS (SCORM 1.2 or 2004).</span>
          <button type="button" onClick={() => setLms((v) => !v)} aria-expanded={lms} data-testid="export-lms-toggle" className={SMALL}>Export for LMS</button>
        </p>
      )}
      {lmsReady && lms && <LmsPanel source={{ export: e.id }} className="mt-2" />}
      {e.status === 'ready' && e.kind === 'tracks' && <Files e={e} people={people} busy={saving} onSave={(i) => void download(i)} />}
      {e.status === 'ready' && e.kind === 'timeline' && <TimelineFiles e={e} busy={saving} onSave={(i) => void download(i)} />}
      {e.status === 'ready' && e.kind !== 'tracks' && e.kind !== 'timeline' && (e.files?.length ?? 0) > 1 && <SideFiles e={e} busy={saving} onSave={(i) => void download(i)} />}
      {e.status === 'ready' && e.subtitles?.track && <p data-testid="export-caption-track-note" className="mt-1.5 text-[12px] leading-snug text-[#4A4E55]">The MP4 has a subtitle track; players list it under subtitles.</p>}
      {e.status === 'ready' && e.skipped?.length ? <p data-testid="export-made-without" className="mt-1.5 text-[12px] leading-snug text-[#4A4E55]">{skippedText(e.skipped, true, e.kind)}</p> : null}
      {e.status === 'ready' && e.chapters?.length ? <FileChapters e={e} chapters={e.chapters} /> : null}
      {e.status === 'ready' && loudnessNote(e.loudness) && <p data-testid="export-loudness-note" className="mt-1.5 text-[12px] leading-snug text-[#4A4E55]">{loudnessNote(e.loudness)}</p>}
      {stale && (
        <p data-testid="export-stale" className="mt-2 flex items-center gap-2 rounded-[12px] bg-[#F6F7F8] px-2.5 py-1.5 text-[12px] leading-snug text-[#2B2E33]">
          <span className="min-w-0 flex-1">Made from an earlier version of this edit.</span>
          <button type="button" onClick={() => void again()} disabled={busy === 'again'} className={SMALL}>{busy === 'again' && <Loader2 size={13} className="animate-spin" aria-hidden />} Export again</button>
        </p>
      )}
      {problem && <p role="alert" className="mt-1.5 text-[12px] font-medium leading-snug text-[#C42A14]">{problem}</p>}
    </li>
  );
}
