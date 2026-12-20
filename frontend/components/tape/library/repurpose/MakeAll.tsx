'use client';

import { useState } from 'react';
import { Check, Download, Loader2, Minus, Sparkles, X } from 'lucide-react';
import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';
import { listCards, loadSuggestions, saveCard } from '@/lib/quotes/quotes';
import { BTN_PRIMARY_SM, BTN_SECONDARY } from '../../ui';
import { draftFrom } from '../QuoteCards';
import type { Draft, RepurposeState } from './repurposeData';
import { afterRefusal, initialSteps, pickQuotes, summary, writeMode, type Step, type StepId, type StepState } from './makeAllRules';

/**
 * Make all and Download pack on a take's drafts (tracker ux-bulk-quick-wins).
 * Patterns: GitHub Actions and Vercel job lists (every step listed with its
 * own state as it runs, a failed step says why and the rest carry on) and
 * Frame.io's "download all" as one ZIP. Each step calls the same endpoint as
 * its single button, so a read-only plan, the AI budget and the hourly limits
 * behave exactly as for one; a draft that is already there is never written
 * over. Rejected: one spinner for the whole run (hides which part failed) and
 * running it automatically (AI costs money; Descript and Castmagic wait for
 * the click too).
 */

type Writer = (kind: 'blog' | 'newsletter', mode: 'ai' | 'starter') => Promise<{ ok: true; draft: Draft } | { ok: false; code?: string; message?: string }>;

const ICON: Record<StepState, React.ReactNode> = {
  waiting: <Minus size={14} aria-hidden className="text-[#6B6F76]" />,
  running: <Loader2 size={14} aria-hidden className="animate-spin" />,
  done: <Check size={14} aria-hidden />,
  skipped: <Check size={14} aria-hidden className="text-[#6B6F76]" />,
  failed: <X size={14} aria-hidden className="text-[#C42A14]" />,
};

async function makeQuotes(takeId: string): Promise<{ state: StepState; note: string }> {
  const data = await loadSuggestions(takeId);
  if (typeof data === 'string') return { state: 'failed', note: data };
  if (!data.transcript) return { state: 'failed', note: 'This take has no transcript yet. Quote cards are made from it.' };
  const cards = await listCards([takeId]);
  const picks = pickQuotes(data.suggestions, typeof cards === 'string' ? [] : cards.map((c) => c.startSec));
  if (!picks.length) return { state: 'skipped', note: 'No new lines to quote.' };
  let made = 0;
  for (const line of picks) {
    const r = await saveCard(draftFrom(takeId, data, line));
    if (typeof r === 'string') return made ? { state: 'done', note: `${made} made. ${r}` } : { state: 'failed', note: r };
    made++;
  }
  return { state: 'done', note: `${made} made. Find them under Moments.` };
}

async function writeOne(kind: 'blog' | 'newsletter', available: boolean, write: Writer): Promise<{ state: StepState; note: string; stop?: boolean }> {
  let mode = writeMode(available);
  let note = '';
  for (let tries = 0; tries < 2; tries++) {
    const r = await write(kind, mode);
    if (r.ok) return { state: 'done', note: note || (mode === 'ai' ? 'Written with AI.' : 'A starter without AI.') };
    const next = afterRefusal(r, mode);
    if (next.next !== 'starter') return { state: 'failed', note: next.note, stop: next.next === 'stop' };
    mode = 'starter'; note = next.note;
  }
  return { state: 'failed', note: 'Could not write it. Try again.' };
}

async function downloadPack(takeId: string, takeName: string): Promise<string> {
  let token: string | null = null;
  try { token = localStorage.getItem('token'); } catch { token = null; }
  const r = await fetch(`${API_BASE_URL}/api/recordings/${takeId}/repurpose/pack`, { credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} }).catch(() => null);
  if (!r) return 'Cue could not be reached. Check your connection.';
  if (!r.ok) return ((await r.json().catch(() => null)) as { message?: string } | null)?.message ?? 'Could not make the pack. Try again.';
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = `${takeName.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Take'} pack.zip`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return '';
}

export function MakeAll({ takeId, takeName, s, onDraft }: { takeId: string; takeName: string; s: RepurposeState; onDraft: (d: Draft) => void }) {
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [busy, setBusy] = useState<'' | 'make' | 'pack'>('');
  const [packNote, setPackNote] = useState('');
  const set = (id: StepId, state: StepState, note = '') => setSteps((all) => (all ?? initialSteps()).map((x) => (x.id === id ? { ...x, state, note } : x)));

  const write: Writer = async (kind, mode) => {
    const b = (await api.post(`/api/recordings/${takeId}/repurpose/${kind}/generate`, { mode })) as { success?: boolean; draft?: Draft; code?: string; message?: string };
    if (b.success && b.draft) { onDraft(b.draft); return { ok: true, draft: b.draft }; }
    return { ok: false, code: b.code, message: b.message };
  };

  const run = async () => {
    setBusy('make'); setPackNote(''); setSteps(initialSteps());
    let stopped = '';
    for (const kind of ['blog', 'newsletter'] as const) {
      if (stopped) { set(kind, 'failed', stopped); continue; }
      if (s.drafts[kind]) { set(kind, 'skipped', 'Already written: kept as it is.'); continue; }
      set(kind, 'running');
      const r = await writeOne(kind, s.available, write);
      set(kind, r.state, r.note);
      if (r.stop) stopped = r.note;
    }
    if (stopped) set('quotes', 'failed', stopped);
    else { set('quotes', 'running'); const q = await makeQuotes(takeId); set('quotes', q.state, q.note); }
    setBusy('');
  };
  const pack = async () => { setBusy('pack'); setPackNote(await downloadPack(takeId, takeName)); setBusy(''); };

  return (
    <div className="mt-3" data-testid="make-all">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy !== ''} onClick={() => { void run(); }} className={BTN_PRIMARY_SM} data-testid="make-all-button">
          {busy === 'make' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Sparkles size={14} aria-hidden />}Make all: blog, newsletter, quote cards
        </button>
        <button type="button" disabled={busy !== ''} onClick={() => { void pack(); }} className={BTN_SECONDARY} data-testid="download-pack">
          {busy === 'pack' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Download size={14} aria-hidden />}Download pack
        </button>
      </div>
      {packNote && <p role="alert" className="mt-2 text-[13px] text-[#C42A14]" data-testid="pack-note">{packNote}</p>}
      {steps && (
        <ol className="mt-3 space-y-1.5 rounded-[14px] bg-white p-3 text-[14px]" aria-label="Make all" data-testid="make-all-steps">
          {steps.map((x) => (
            <li key={x.id} data-testid="make-all-step" data-step={x.id} data-state={x.state} className="flex items-start gap-2">
              <span className="mt-0.5">{ICON[x.state]}</span>
              <span><span className="font-medium">{x.label}</span>{x.note && <span className={x.state === 'failed' ? ' text-[#C42A14]' : ' text-[#4A4E55]'}> · {x.note}</span>}</span>
            </li>
          ))}
          <li role="status" className="pt-1 text-[13px] text-[#4A4E55]" data-testid="make-all-summary">{summary(steps)}</li>
        </ol>
      )}
    </div>
  );
}
