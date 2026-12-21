'use client';

import { useState } from 'react';
import { Layers } from 'lucide-react';
import { addShareVersion, isFailure } from '@/lib/review/api';
import type { ShareLinkView } from '@/lib/review/types';
import { FOCUS, INPUT } from '../ui';

/**
 * Versions on a review link (collab-link-version-stack; Frame.io's version
 * stack, Vimeo's "add a version" on a review link). A link made with "Show
 * newer versions on this link" follows every new export by itself. Any other
 * export link shows only its own export until the owner adds a later one here
 * ("Add to this link"); reviewers can then switch between exactly those. With
 * the workspace's Require approval on, a version shows only once approved.
 */

export interface VersionChoice { id: string; label: string }

export function LinkVersions({ s, choices, onChanged }: { s: ShareLinkView; choices: VersionChoice[]; onChanged: () => void }) {
  const [pick, setPick] = useState('');
  const [problem, setProblem] = useState('');
  if (s.kind !== 'export') return null;
  if (s.stack) return <p className="inline-flex items-center gap-1 text-[12px] text-[#4A4E55]"><Layers size={12} aria-hidden /> Shows every new export of this edit</p>;
  const on = s.versionIds ?? [];
  const left = choices.filter((c) => !on.includes(c.id));
  if (on.length <= 1 && left.length === 0) return null;
  const add = async () => {
    if (!pick) return;
    const r = await addShareVersion(s.id, pick);
    if (isFailure(r)) { setProblem(r.error); return; }
    setProblem(''); setPick(''); onChanged();
  };
  return (
    <div className="space-y-1 text-[12px]" data-testid="share-versions">
      {on.length > 1 && <p className="inline-flex items-center gap-1 text-[#4A4E55]"><Layers size={12} aria-hidden /> {on.length} versions on this link</p>}
      {left.length > 0 && (
        <div className="flex items-center gap-2">
          <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Export to add" data-testid="share-version-pick" className={`${INPUT} w-auto py-1 text-[12px]`}>
            <option value="">Add another export…</option>
            {left.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
          <button type="button" disabled={!pick} onClick={() => void add()} data-testid="share-version-add" className={`rounded-full px-2 py-1 font-medium ring-1 ring-[#E3E5E8] hover:ring-black disabled:opacity-40 ${FOCUS}`}>Add to this link</button>
        </div>
      )}
      {problem && <p role="status" className="text-[#C42A14]">{problem}</p>}
    </div>
  );
}
