'use client';

import { useEffect, useState } from 'react';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, SEGMENT, SEGMENTED } from '../ui';
import { BookendChoice } from '../bookends/BookendChoice';
import type { BookendChoice as BookendPick } from '@/lib/bookends/api';
import { clock, podcastApi, type Episode, type EpisodeBody, type SourceOption } from '@/lib/podcast/api';

/**
 * Make or change an episode. Spotify for Creators and Transistor end the
 * same way: one choice of Publish now, Schedule (a date and time) or Save as
 * draft, with the main button saying what will happen. The sound comes from
 * an audio export (chapters and captions come with it) or a take.
 */

type Mode = EpisodeBody['publish'];
const MODES: ReadonlyArray<[Mode, string]> = [['now', 'Publish now'], ['schedule', 'Schedule'], ['draft', 'Draft']];
const LABEL = 'mb-1.5 block text-[14px] font-medium';

/** yyyy-mm-ddThh:mm in local time, for a datetime-local field. */
function localInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const modeOf = (e: Episode | null): Mode => (!e || e.status === 'published' ? 'now' : e.status === 'scheduled' ? 'schedule' : 'draft');

function SourcePicker({ podcastId, value, onPick }: { podcastId: string; value: string; onPick: (s: SourceOption | null) => void }) {
  const [sources, setSources] = useState<SourceOption[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void podcastApi.sources(podcastId).then((r) => { if (r.ok) setSources(r.body.sources); else setError(r.message); });
  }, [podcastId]);
  const exports = (sources ?? []).filter((s) => s.kind === 'export');
  const takes = (sources ?? []).filter((s) => s.kind === 'take');
  const opt = (s: SourceOption) => <option key={`${s.kind}:${s.id}`} value={`${s.kind}:${s.id}`}>{s.name}{s.durationSec ? ` (${clock(s.durationSec)})` : ''} · {s.detail}</option>;
  return (
    <div>
      <label htmlFor="episode-source" className={LABEL}>Sound</label>
      <select id="episode-source" value={value} disabled={!sources} onChange={(e) => onPick((sources ?? []).find((s) => `${s.kind}:${s.id}` === e.target.value) ?? null)} className={INPUT}>
        <option value="">{sources ? 'Choose an export or a take' : 'Loading'}</option>
        {exports.length > 0 && <optgroup label="Audio exports">{exports.map(opt)}</optgroup>}
        {takes.length > 0 && <optgroup label="Takes">{takes.map(opt)}</optgroup>}
      </select>
      {error && <p role="alert" className="mt-1 text-[14px] text-[#C42A14]">{error}</p>}
      {sources && exports.length === 0 && <p className="mt-1 text-[13px] text-[#4A4E55]">No audio exports yet. In the editor, Export with the Podcast (MP3) preset to bring chapters and captions along.</p>}
    </div>
  );
}

function PublishChoice({ mode, at, onMode, onAt }: { mode: Mode; at: string; onMode: (m: Mode) => void; onAt: (v: string) => void }) {
  return (
    <div>
      <p className={LABEL} id="episode-publish">When</p>
      <div role="radiogroup" aria-labelledby="episode-publish" className={`w-fit ${SEGMENTED}`}>
        {MODES.map(([m, label]) => <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => onMode(m)} className={SEGMENT}>{label}</button>)}
      </div>
      {mode === 'schedule' && <input type="datetime-local" aria-label="Publish at" value={at} min={localInput(new Date(Date.now() + 120_000))} onChange={(e) => onAt(e.target.value)} className={`mt-2 max-w-[260px] ${INPUT}`} />}
    </div>
  );
}

function useEpisodeForm(e: Episode | null, nextNumber: number) {
  const [title, setTitle] = useState(e?.title ?? '');
  const [notes, setNotes] = useState(e?.notes ?? '');
  const [season, setSeason] = useState(e?.season ? String(e.season) : '');
  const [number, setNumber] = useState(e ? (e.episode ? String(e.episode) : '') : String(nextNumber));
  const [explicit, setExplicit] = useState(e?.explicit === undefined ? '' : e.explicit ? 'yes' : 'no');
  const [mode, setMode] = useState<Mode>(modeOf(e));
  const [at, setAt] = useState(e?.publishAt && e.status === 'scheduled' ? localInput(new Date(e.publishAt)) : localInput(new Date(Date.now() + 86_400_000)));
  const body = (): EpisodeBody => ({
    title: title.trim(), notes, season: season ? Number(season) : null, episode: number ? Number(number) : null,
    explicit: explicit === '' ? null : explicit === 'yes', publish: mode, ...(mode === 'schedule' ? { publishAt: new Date(at).toISOString() } : {}),
  });
  const publishChanged = !e || mode !== modeOf(e) || (mode === 'schedule' && new Date(at).toISOString() !== e.publishAt);
  return { title, setTitle, notes, setNotes, season, setSeason, number, setNumber, explicit, setExplicit, mode, setMode, at, setAt, body, publishChanged };
}

export function EpisodeDialog({ podcastId, episode, nextNumber, onClose, onSaved }: { podcastId: string; episode: Episode | null; nextNumber: number; onClose: () => void; onSaved: () => void }) {
  const f = useEpisodeForm(episode, nextNumber);
  const [source, setSource] = useState<SourceOption | null>(null);
  const [bookends, setBookends] = useState<BookendPick>('show');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    const body = f.body();
    const words = { title: body.title, notes: body.notes, season: body.season, episode: body.episode, explicit: body.explicit };
    const r = episode
      ? await podcastApi.updateEpisode(podcastId, episode.id, f.publishChanged ? body : words)
      : await podcastApi.createEpisode(podcastId, { ...body, source: { kind: source?.kind ?? 'export', id: source?.id ?? '' }, ...(bookends !== 'show' ? { bookends } : {}) });
    setBusy(false);
    if (r.ok) onSaved(); else setError(r.message);
  };
  const action = f.mode === 'now' ? (episode?.status === 'published' ? 'Save' : 'Publish') : f.mode === 'schedule' ? 'Schedule' : 'Save draft';
  const canSave = Boolean(f.title.trim()) && (Boolean(episode) || Boolean(source)) && !busy;
  return (
    <Modal open onClose={onClose} title={episode ? 'Edit episode' : 'New episode'} maxWidth="max-w-xl"
      footer={<div className="flex justify-end gap-2"><button type="button" onClick={onClose} className={BTN_SECONDARY}>Cancel</button><button type="button" disabled={!canSave} onClick={() => void save()} className={BTN_PRIMARY} data-testid="episode-save">{busy ? 'Saving' : action}</button></div>}>
      <div className="space-y-4">
        {!episode && <SourcePicker podcastId={podcastId} value={source ? `${source.kind}:${source.id}` : ''} onPick={(s) => { setSource(s); if (s && !f.title.trim()) f.setTitle(s.name); }} />}
        {/* The show's intro and outro, levelled with the episode to -16 LUFS (backend services/podcast/episodeBookends.ts). */}
        {!episode && source && (source.bookends
          ? <p className="text-[13px] text-[#4A4E55]" data-testid="bookend-line">This export already starts and ends with the show&apos;s intro and outro.</p>
          : <BookendChoice showId={source.showId} picture={false} value={bookends} onChange={setBookends} preview={{ kind: source.kind, id: source.id }} />)}
        {episode?.bookends && <p className="text-[13px] text-[#4A4E55]">Intro and outro: {[episode.bookends.intro, episode.bookends.outro].filter(Boolean).join(' and ')}.</p>}
        <div><label htmlFor="episode-title" className={LABEL}>Title</label><input id="episode-title" value={f.title} maxLength={255} onChange={(e) => f.setTitle(e.target.value)} className={INPUT} /></div>
        <div>
          <label htmlFor="episode-notes" className={LABEL}>Show notes</label>
          <textarea id="episode-notes" value={f.notes} rows={5} maxLength={20000} onChange={(e) => f.setNotes(e.target.value)} className={INPUT} />
          <p className="mt-1 text-[13px] text-[#4A4E55]">Plain text, or simple HTML: paragraphs, links, lists, bold and italic.</p>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div><label htmlFor="episode-season" className={LABEL}>Season</label><input id="episode-season" inputMode="numeric" value={f.season} onChange={(e) => f.setSeason(e.target.value.replace(/\D/g, ''))} className={INPUT} /></div>
          <div><label htmlFor="episode-number" className={LABEL}>Episode</label><input id="episode-number" inputMode="numeric" value={f.number} onChange={(e) => f.setNumber(e.target.value.replace(/\D/g, ''))} className={INPUT} /></div>
          <div><label htmlFor="episode-explicit" className={LABEL}>Explicit</label>
            <select id="episode-explicit" value={f.explicit} onChange={(e) => f.setExplicit(e.target.value)} className={INPUT}><option value="">As the podcast</option><option value="yes">Yes</option><option value="no">No</option></select>
          </div>
        </div>
        <PublishChoice mode={f.mode} at={f.at} onMode={f.setMode} onAt={f.setAt} />
        {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
      </div>
    </Modal>
  );
}
