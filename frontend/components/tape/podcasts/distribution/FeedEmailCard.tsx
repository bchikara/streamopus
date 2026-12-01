'use client';

import { useState } from 'react';
import { INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '../../ui';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { emailLine, needsEmail, type Distribution, type EmailMode } from '@/lib/podcast/distributionState';
import { distributionApi } from '@/lib/podcast/distribution';

/**
 * Where the owner email sits in the public feed. Spotify, YouTube, Amazon and
 * Deezer prove a show is yours by emailing a code to that address; the rest
 * of the time it mostly draws spam. Pattern from Transistor's and Captivate's
 * "show email in feed" setting, with a time limit like a Slack status ("for 7
 * days"): a three-way choice saved at once, the feed drops the email by
 * itself when the days run out, and the card names the apps still waiting on
 * a code so the choice has a reason next to it.
 */

const DAY_CHOICES = [3, 7, 14, 30];
const MODES: Array<{ id: EmailMode; label: string }> = [{ id: 'always', label: 'Always' }, { id: 'temporary', label: 'For a few days' }, { id: 'hidden', label: 'Hidden' }];

export function FeedEmailCard({ podcastId, data, onData }: { podcastId: string; data: Distribution; onData: (d: Distribution) => void }) {
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const e = data.email;
  const choose = async (mode: EmailMode, n = days) => {
    setBusy(true);
    const r = await distributionApi.email(podcastId, mode, mode === 'temporary' ? n : undefined);
    setBusy(false);
    if (r.ok) { setError(''); onData(r.body.distribution); } else setError(r.message);
  };
  const waiting = needsEmail(data.directories).map((d) => d.name);
  return (
    <section aria-labelledby="dist-email">
      <h3 id="dist-email" className="font-tape-display text-[22px] font-medium">Owner email in the feed</h3>
      <div className={`mt-3 ${LIST_CARD}`}>
        <div className="space-y-3 p-4">
          <p className="text-[15px]" role="status" data-testid="dist-email-line">{emailLine(e)}</p>
          <div role="radiogroup" aria-label="Show the owner email in the feed" onKeyDown={(k) => rovingKeyDown(k, '[role="radio"]', { activate: true })} className={`${SEGMENTED} w-fit max-w-full flex-wrap`}>
            {MODES.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={e.mode === m.id} tabIndex={e.mode === m.id ? 0 : -1} disabled={busy || !e.hasEmail} onClick={() => void choose(m.id)} className={SEGMENT}>{m.label}</button>
            ))}
          </div>
          {e.hasEmail && (
            <div className="flex flex-wrap items-center gap-2 text-[14px]">
              <label htmlFor="dist-email-days" className="text-[#4A4E55]">Days to show it</label>
              <select id="dist-email-days" value={days} disabled={busy} onChange={(ev) => { const n = Number(ev.target.value); setDays(n); if (e.mode === 'temporary') void choose('temporary', n); }} className={`${INPUT} w-auto py-1.5`}>
                {DAY_CHOICES.map((n) => <option key={n} value={n}>{n} days</option>)}
              </select>
            </div>
          )}
          {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
        </div>
        <p className="p-4 text-[14px] text-[#4A4E55]">
          {waiting.length ? `Still to verify by email: ${waiting.join(', ')}. Show the email while you claim the show, then hide it.` : 'Every app that verifies by email is done. You can hide the email.'}
          {' '}Apple and iHeart verify by signing in, not by email.
        </p>
      </div>
    </section>
  );
}
