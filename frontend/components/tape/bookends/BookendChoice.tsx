'use client';

import { useEffect, useState } from 'react';
import { Loader2, Play } from 'lucide-react';
import { BTN_SECONDARY, INPUT, SEGMENT, SEGMENTED } from '../ui';
import { loadLibrary, type LibraryData } from '@/lib/assets/api';
import { choiceLine, loadBookends, previewBookends, type BookendChoice as Choice, type PreviewSource, type ShowBookends } from '@/lib/bookends/api';

/**
 * Intro and outro for one export or podcast episode (tracker pod-intro-outro): the show's by
 * default, none, or other files from the library, with a preview on the take. The Riverside and
 * Descript export pattern: the show's template is on unless this one says otherwise, and the
 * sheet says in one line what will be added before anything is rendered.
 */

const LABEL = 'text-[13px] font-semibold text-black';
const HINT = 'text-[13px] leading-snug text-[#4A4E55]';
type Mode = 'show' | 'none' | 'custom';
const MODES: ReadonlyArray<[Mode, string]> = [['show', 'Show\'s'], ['none', 'None'], ['custom', 'Other']];

function Custom({ value, onChange }: { value: { intro: string | null; outro: string | null }; onChange: (v: { intro: string | null; outro: string | null }) => void }) {
  const [files, setFiles] = useState<LibraryData['assets'] | null>(null);
  useEffect(() => { void loadLibrary().then((r) => setFiles('assets' in r ? r.assets.filter((a) => a.kind === 'sound' || a.kind === 'video') : [])); }, []);
  const pick = (which: 'intro' | 'outro') => (
    <select aria-label={`Other ${which}`} value={value[which] ?? ''} disabled={!files} onChange={(e) => onChange({ ...value, [which]: e.target.value || null })} className={INPUT}>
      <option value="">{which === 'intro' ? 'No intro' : 'No outro'}</option>
      {(files ?? []).map((f) => <option key={f.id} value={f.id}>{f.name}{f.kind === 'video' ? ' (video)' : ''}</option>)}
    </select>
  );
  return <div className="grid gap-2 sm:grid-cols-2">{pick('intro')}{pick('outro')}</div>;
}

export function BookendChoice({ showId, picture, value, onChange, preview, note }: {
  showId: string | undefined; picture: boolean; value: Choice; onChange: (c: Choice) => void;
  /** A take or export of the show to hear the joins on. */
  preview?: PreviewSource; note?: string;
}) {
  const [show, setShow] = useState<ShowBookends | null>(null);
  const [busy, setBusy] = useState(false);
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { if (showId) void loadBookends(showId).then((r) => setShow(r.ok ? r.value : null)); else setShow(null); }, [showId]);
  useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);
  const mode: Mode = typeof value === 'object' ? 'custom' : value;
  const listen = async () => {
    if (!showId || !preview) return;
    setBusy(true); setError('');
    const r = await previewBookends(showId, preview, value);
    setBusy(false);
    if (r.ok) setSrc(r.value); else setError(r.message);
  };
  const canPreview = Boolean(showId && preview && !picture && mode !== 'none' && (mode === 'custom' || show?.intro || show?.outro));
  return (
    <div className="space-y-1.5" data-testid="bookend-choice">
      <p className={LABEL} id="bookend-choice-label">Intro and outro</p>
      <div role="radiogroup" aria-labelledby="bookend-choice-label" className={`w-fit ${SEGMENTED}`}>
        {MODES.map(([m, label]) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => onChange(m === 'custom' ? { mode: 'custom', intro: null, outro: null } : m)} className={SEGMENT}>{label}</button>
        ))}
      </div>
      {typeof value === 'object' && <Custom value={value} onChange={(v) => onChange({ mode: 'custom', ...v })} />}
      <p className={HINT} data-testid="bookend-line">{note ?? choiceLine(show, value, picture)}</p>
      {canPreview && (
        <div className="space-y-1.5">
          <button type="button" onClick={() => void listen()} disabled={busy} className={`${BTN_SECONDARY} min-h-9 py-1 text-[13px]`}>
            {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Play size={14} aria-hidden />} Preview the joins
          </button>
          {src && <audio controls autoPlay src={src} className="w-full" />}
          {error && <p role="alert" className="text-[13px] text-[#C42A14]">{error}</p>}
        </div>
      )}
    </div>
  );
}
