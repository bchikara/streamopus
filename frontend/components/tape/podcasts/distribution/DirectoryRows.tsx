'use client';

import { useState } from 'react';
import { ChevronDown, ExternalLink } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, FOCUS_INSET, INPUT, LIST_CARD } from '../../ui';
import { directoryChip, type Distribution, type DirectoryView, type Tone } from '@/lib/podcast/distributionState';
import { distributionApi } from '@/lib/podcast/distribution';

/**
 * One row per podcast directory. Pattern from Transistor's and Buzzsprout's
 * distribution pages: the row says where the show stands (Ready, Submitted,
 * Live) and opens in place to the directory's own steps, an external link to
 * its submit page and a field for the show's link once it is live. Cue never
 * claims to submit for you: only Podcast Index has an open API for adding a
 * feed, so only it gets an "Add" button, and only when the server has a key.
 */

const TONE: Record<Tone, string> = {
  done: 'bg-[#C7F000] text-black ring-1 ring-black',
  ready: 'bg-white text-black ring-1 ring-black',
  waiting: CHIP,
  blocked: 'bg-white text-[#C42A14] ring-1 ring-[#C42A14]',
};

type Save = (run: () => ReturnType<typeof distributionApi.get>) => Promise<string>;

function SubmitAction({ d, podcastId, canApi, save }: { d: DirectoryView; podcastId: string; canApi: boolean; save: Save }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const main = d.ready && d.status === 'not-submitted';
  if (d.api === 'podcastindex' && canApi && d.status !== 'live') {
    const add = async () => { setBusy(true); setNote(await save(() => distributionApi.podcastIndex(podcastId))); setBusy(false); };
    return <><button type="button" disabled={busy || !d.ready} onClick={() => void add()} className={BTN_PRIMARY_SM}>{busy ? 'Adding' : 'Add to Podcast Index'}</button>{note && <p role="alert" className="w-full text-[14px] text-[#C42A14]">{note}</p>}</>;
  }
  if (!d.submitUrl) return null;
  return (
    <a href={d.submitUrl} target="_blank" rel="noopener noreferrer" className={main ? BTN_PRIMARY_SM : BTN_SECONDARY}>
      Open {d.name} <ExternalLink size={14} aria-hidden /><span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

function StatusControls({ d, podcastId, save }: { d: DirectoryView; podcastId: string; save: Save }) {
  const [link, setLink] = useState(d.url ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (status: DirectoryView['status'], url?: string) => {
    setBusy(true);
    setError(await save(() => distributionApi.directory(podcastId, d.id, status, url)));
    setBusy(false);
  };
  const inputId = `dist-live-${d.id}`;
  return (
    <div className="mt-3 space-y-2">
      {d.status === 'not-submitted' && d.via === 'direct' && <button type="button" disabled={busy} onClick={() => void run('submitted')} className={BTN_SECONDARY}>I submitted it</button>}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run('live', link.trim()); }}>
        <div className="min-w-[220px] flex-1">
          <label htmlFor={inputId} className="mb-1 block text-[14px] font-medium">Link to the show in {d.name}</label>
          <input id={inputId} type="url" inputMode="url" placeholder="https://" value={link} onChange={(e) => { setLink(e.target.value); setError(''); }} className={INPUT} />
        </div>
        <button type="submit" disabled={busy || !link.trim()} className={BTN_SECONDARY}>{d.status === 'live' ? 'Save link' : 'Mark live'}</button>
        {d.status !== 'not-submitted' && <button type="button" disabled={busy} onClick={() => void run('not-submitted')} className={BTN_SECONDARY}>Start over</button>}
      </form>
      {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
    </div>
  );
}

function Row({ d, podcastId, canApi, save }: { d: DirectoryView; podcastId: string; canApi: boolean; save: Save }) {
  const [open, setOpen] = useState(false);
  const chip = directoryChip(d);
  const panel = `dist-dir-${d.id}`;
  return (
    <li data-testid={`dist-dir-${d.id}`}>
      <button type="button" aria-expanded={open} aria-controls={panel} onClick={() => setOpen((o) => !o)} className={`flex w-full items-center gap-3 p-4 text-left hover:bg-[#F6F7F8] ${FOCUS_INSET}`}>
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] font-medium">{d.name}</span>
          <span className="block text-[13px] text-[#4A4E55]">{d.status === 'live' && d.url ? 'Listed' : d.wait}</span>
        </span>
        <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-medium ${TONE[chip.tone]}`}>{chip.label}</span>
        <ChevronDown size={16} aria-hidden className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div id={panel} className="px-4 pb-4">
          {d.blocking.length > 0 && (
            <div className="mb-3 rounded-[12px] bg-[#F6F7F8] p-3">
              <p className="text-[14px] font-medium">{d.name} will refuse the feed until these are fixed:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[14px] text-[#4A4E55]">{d.blocking.map((b) => <li key={b.id}>{b.label}{b.fix ? `: ${b.fix}` : ''}</li>)}</ul>
            </div>
          )}
          <ol className="list-decimal space-y-1 pl-5 text-[14px] text-[#4A4E55]">{d.steps.map((s) => <li key={s}>{s}</li>)}</ol>
          {d.status === 'live' && d.url && <p className="mt-2 text-[14px]"><a href={d.url} target="_blank" rel="noopener noreferrer" className="underline">See the show in {d.name}</a></p>}
          <div className="mt-3 flex flex-wrap items-center gap-2"><SubmitAction d={d} podcastId={podcastId} canApi={canApi} save={save} /></div>
          <StatusControls d={d} podcastId={podcastId} save={save} />
        </div>
      )}
    </li>
  );
}

export function DirectoryRows({ podcastId, data, onData }: { podcastId: string; data: Distribution; onData: (d: Distribution) => void }) {
  const save: Save = async (run) => {
    const r = await run();
    if (!r.ok) return r.message;
    onData(r.body.distribution);
    return '';
  };
  return (
    <section aria-labelledby="dist-dirs">
      <h3 id="dist-dirs" className="font-tape-display text-[22px] font-medium">Podcast apps</h3>
      <p className="mt-1 text-[15px] text-[#4A4E55]">Each app has its own sign-up. Open it, paste the feed link, and come back to mark it.</p>
      <ul className={`mt-3 ${LIST_CARD}`}>
        {data.directories.map((d) => <Row key={d.id} d={d} podcastId={podcastId} canApi={data.podcastIndex.available} save={save} />)}
      </ul>
    </section>
  );
}
