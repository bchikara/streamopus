'use client';

import { useState } from 'react';
import { useApiData } from '@/lib/net/useApiData';
import { getAutoResults, putAutoResults } from '@/lib/tools/api';
import { Row, Switch } from './parts';

/**
 * Settings > AI services: "Automatic transcript and clips" (Riverside runs
 * Magic Clips on every recording, with a switch to stop it). On by default;
 * it uses the plan's AI hours, so it can be turned off. Saved at once, a
 * failed save puts the switch back (UsageSharingRow does the same).
 */
const HINT = 'After every upload or finished recording, Cue writes the transcript, then finds clips and chapters. It uses your plan’s AI hours and stops when they run out.';

export function AutoResultsRow() {
  const q = useApiData<boolean>('auto-results', async () => {
    const on = await getAutoResults();
    if (on === null) throw new Error('not loaded');
    return on;
  });
  const [problem, setProblem] = useState<string | null>(null);
  const on = q.data;
  if (on === undefined || on === null) return <Row title="Automatic transcript and clips" hint={q.error ? 'Could not load this setting.' : HINT}><span className="text-[14px] text-[#4A4E55]">{q.error ? '' : 'Loading'}</span></Row>;
  const set = (next: boolean) => {
    q.setData(next);
    setProblem(null);
    void putAutoResults(next).then((saved) => {
      if (saved === null) { q.setData(on); setProblem('That change was not saved. Try again.'); }
    });
  };
  return (
    <Row title="Automatic transcript and clips" hint={problem ?? HINT}>
      <span data-testid="auto-results"><Switch label="Automatic transcript and clips" on={on} onChange={set} /></span>
      <span role="status" className="sr-only">{problem ?? ''}</span>
    </Row>
  );
}
