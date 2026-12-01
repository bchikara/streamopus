'use client';

import { useState } from 'react';
import { ChevronDown, Loader2, Play, Settings2 } from 'lucide-react';
import { BTN_PRIMARY, BTN_SECONDARY, CHIP, FOCUS, LIST_CARD } from '../ui';
import { Switch } from '../settings/parts';
import { DraftRow } from './DraftRow';
import { PublisherSettingsDialog } from './PublisherSettingsDialog';
import { getPublisherLog, pausePublisher, runPublisher, savePublisher, type LogLine, type Publisher } from '@/lib/social/publisherApi';
import { usePublisher } from '@/lib/social/usePublisher';
import { agoLabel, MODE_LABEL, quietLine, workerStatus } from '@/lib/social/publisherWords';

/**
 * The Publisher AI worker, at the top of Library > Posts (where /dashboard/grow
 * now lands). References and the patterns taken:
 * - Buffer's AI Assistant: the AI writes, a person publishes. So the default
 *   is "drafts for approval"; nothing is posted until someone approves.
 * - Opus Clip auto-post: autopilot is opted into per connected account and
 *   picks the top clips by score into posting slots, under a cap.
 * - Typefully's queue: each draft shows the time it would go, and its words
 *   edit in place.
 * - Linear's triage inbox: a count of what waits for you, and Approve /
 *   Reject on each row with the reason on the row.
 * Pause all is one switch on the card (Buffer's "Pause queue"), never a
 * modal. Rejected: a modal per draft, auto-posting by default, any invented
 * score (the score shown is the Clipper's own 0-100 ranking).
 */

function Activity() {
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState<LogLine[] | null>(null);
  const [problem, setProblem] = useState('');
  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (!next) return;
    const r = await getPublisherLog(50);
    if (r.ok) { setLog(r.value); setProblem(''); } else setProblem(r.message);
  };
  return (
    <section className="mt-5" aria-label="Publisher activity">
      <button type="button" aria-expanded={open} onClick={() => { void toggle(); }} className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[14px] font-medium ${FOCUS}`} data-testid="publisher-activity">
        <ChevronDown size={15} aria-hidden className={open ? 'rotate-180 transition-transform' : 'transition-transform'} /> Activity: why each clip and time
      </button>
      {open && (
        <div className="mt-2">
          {problem && <p role="alert" className="text-[14px] text-[#C42A14]">{problem}</p>}
          {!log && !problem && <p className="text-[14px] text-[#6B6F76]">Loading…</p>}
          {log && !log.length && <p className="text-[14px] text-[#6B6F76]">Nothing yet. Each decision the Publisher makes is written here.</p>}
          {log && log.length > 0 && (
            <ul className={`${LIST_CARD} max-h-[360px] overflow-y-auto`}>
              {log.map((l) => (
                <li key={l.id} className="px-4 py-2.5 text-[14px]">
                  <span className="mr-2 text-[13px] text-[#6B6F76]">{agoLabel(l.at)}</span>{l.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function Header({ p, onChange }: { p: Publisher; onChange: (p: Publisher) => void }) {
  const [busy, setBusy] = useState<'' | 'on' | 'run' | 'pause'>('');
  const [note, setNote] = useState('');
  const [settings, setSettings] = useState(false);
  const autoAccounts = p.accounts.filter((a) => a.mode === 'auto').length;
  const draftAccounts = p.accounts.filter((a) => a.mode === 'drafts').length;
  const st = workerStatus({ enabled: p.enabled, paused: p.paused, pending: p.pending, autoAccounts, draftAccounts });
  const act = async (what: 'on' | 'run' | 'pause', paused?: boolean) => {
    setBusy(what); setNote('');
    if (what === 'run') {
      const r = await runPublisher();
      setNote(r.ok ? (r.value ? `Looking at ${r.value} take${r.value === 1 ? '' : 's'} with clips from the last 14 days.` : 'No takes with clips in the last 14 days.') : r.message);
    } else {
      const r = what === 'on' ? await savePublisher({ enabled: true }) : await pausePublisher(Boolean(paused));
      if (r.ok) onChange(r.value); else setNote(r.message);
    }
    setBusy('');
  };
  const chip = st.tone === 'paused' ? 'bg-black text-white' : st.tone === 'on' ? 'bg-[#C7F000] text-black' : 'bg-white text-[#4A4E55] ring-1 ring-[#E3E5E8]';
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 max-w-[620px]">
        <h2 className="flex items-center gap-3 font-tape-display text-[24px] font-medium">Publisher <span className={`rounded-full px-2.5 py-0.5 font-tape text-[13px] font-medium ${chip}`} data-testid="publisher-status">{st.label}</span></h2>
        <p className="mt-1 text-[15px] text-[#4A4E55]" aria-live="polite">{st.line}</p>
        {p.enabled && (
          <p className="mt-1 text-[14px] text-[#6B6F76]">
            {p.lastRun ? `Last run ${agoLabel(p.lastRun.at)}: ${p.lastRun.note}` : 'No run yet. It runs when a take’s clips are ready.'} {quietLine(p.quietHours)}. Drafts clips scoring {p.draftThreshold}+. Words by {p.aiCopy ? 'AI' : 'built-in rules (AI writing is not set up)'}.
          </p>
        )}
        {note && <p role="status" className="mt-1 text-[14px]">{note}</p>}
      </div>
      {p.canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          {!p.enabled && <button type="button" disabled={Boolean(busy)} onClick={() => { void act('on'); }} className={BTN_PRIMARY} data-testid="publisher-on">{busy === 'on' && <Loader2 size={16} className="animate-spin" aria-hidden />}Turn on</button>}
          {p.enabled && (
            <span className="flex items-center gap-2 text-[14px] font-medium">
              <Switch label="Pause all" on={p.paused} onChange={(v) => { void act('pause', v); }} /> Pause all
            </span>
          )}
          {p.enabled && !p.paused && <button type="button" disabled={Boolean(busy)} onClick={() => { void act('run'); }} className={BTN_SECONDARY}>{busy === 'run' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Play size={14} aria-hidden />}Run now</button>}
          <button type="button" onClick={() => setSettings(true)} className={BTN_SECONDARY} data-testid="publisher-settings"><Settings2 size={14} aria-hidden /> Settings</button>
        </div>
      )}
      {settings && <PublisherSettingsDialog publisher={p} open={settings} onClose={() => setSettings(false)} onSaved={onChange} />}
    </div>
  );
}

export function PublisherPanel() {
  const { publisher: p, setPublisher, drafts, error, reload } = usePublisher();
  if (!p) return error ? <p className="mt-8 text-[14px] text-[#C42A14]">{error}</p> : null;
  const open = (drafts ?? []).filter((d) => d.status === 'pending' || d.status === 'approved' || d.status === 'failed');
  return (
    <section id="publisher" aria-label="Publisher" className="mt-8 rounded-[20px] bg-[#F6F7F8] p-5" data-testid="publisher-panel">
      <Header p={p} onChange={(n) => { setPublisher(n); void reload(); }} />
      {p.enabled && (
        <>
          <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Accounts">
            {p.accounts.map((a) => <li key={a.accountId} className={CHIP}>{a.name}: {MODE_LABEL[a.mode]}{a.platformState === 'not-set-up' ? ' (not set up)' : ''}</li>)}
            {p.unavailable.map((u) => <li key={u.id} className={CHIP}>{u.name}: not available yet</li>)}
          </ul>
          {!p.hasSlots && <p className="mt-3 text-[14px]">Add Posting times below so drafts get a time to go.</p>}
          {open.length > 0 && (
            <div className="mt-5">
              <h3 className="text-[15px] font-semibold">Waiting for you ({p.pending})</h3>
              <ul className={`mt-2 ${LIST_CARD}`}>{open.map((d) => <DraftRow key={d.id} draft={d} timeZone={p.timeZone} canEdit={p.canEdit} onChange={() => { void reload(); }} />)}</ul>
            </div>
          )}
          {open.length === 0 && <p className="mt-4 text-[14px] text-[#4A4E55]">Nothing waiting for approval. New drafts appear here when a take&apos;s clips are ready.</p>}
          <Activity />
        </>
      )}
    </section>
  );
}
