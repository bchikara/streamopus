'use client';

import { useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { resetSeriesLink, type SeriesView } from '@/lib/series/seriesApi';
import { BTN_SECONDARY } from '../ui';

/**
 * The series' join links, reset on purpose (backend POST /api/series/:id/link/reset).
 * Zoom's "Regenerate" meeting link and Google Calendar's "Reset" Meet link:
 * an inline confirm that says what happens (the old link stops for every
 * date, invitees get the new one), then the new link shown in place. No modal.
 */

type Which = 'guest' | 'producer';
const LABEL: Record<Which, string> = { guest: 'guest link', producer: 'producer link' };

export function SeriesLinkReset({ series }: { series: SeriesView }) {
  const [asking, setAsking] = useState<Which | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ which: Which; link: string; notified: number } | null>(null);
  const [error, setError] = useState('');
  const reset = async (which: Which) => {
    setBusy(true); setError('');
    try { setDone({ which, ...(await resetSeriesLink(series.id, which)) }); setAsking(null); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not reset the link. Try again.'); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 rounded-[16px] bg-[#F6F7F8] p-4" data-testid="series-link-reset">
      <p className="text-[14px] font-medium">Series links</p>
      <p className="text-[13px] text-[#4A4E55]">One link opens whichever date is on now or next. Reset it if it was shared with the wrong people.</p>
      {asking ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="w-full text-[13px]">The old {LABEL[asking]} stops opening every date in {series.name}. Everyone invited as a {asking} gets the new one by email.</p>
          <button type="button" disabled={busy} onClick={() => void reset(asking)} className={BTN_SECONDARY} data-testid="series-link-reset-confirm">{busy && <Loader2 size={14} className="animate-spin" aria-hidden />}Reset the {LABEL[asking]}</button>
          <button type="button" onClick={() => setAsking(null)} className={BTN_SECONDARY}>Keep it</button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {(['guest', 'producer'] as const).map((w) => (
            <button key={w} type="button" onClick={() => { setDone(null); setAsking(w); }} className={BTN_SECONDARY} data-testid={`series-link-reset-${w}`}><RotateCcw size={14} aria-hidden />Reset {LABEL[w]}</button>
          ))}
        </div>
      )}
      {done && (
        <p role="status" className="text-[13px]" data-testid="series-link-new">
          New {LABEL[done.which]}: <span className="break-all font-medium">{done.link}</span>{done.notified ? ` Sent to ${done.notified} ${done.notified === 1 ? 'person' : 'people'}.` : ''}
        </p>
      )}
      {error && <p role="alert" className="text-[13px] font-medium text-[#C42A14]">{error}</p>}
    </div>
  );
}
