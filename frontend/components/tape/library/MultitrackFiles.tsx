'use client';

import { INPUT } from '../ui';
import { ROLE_LABEL, type MultitrackRole, type PlannedFile } from '@/lib/upload/multitrack';

/**
 * Who is in each file, when several files of one moment become one take.
 * Riverside asks only "same session or not"; Descript's multitrack import and
 * Premiere's "Synchronize" leave who-is-who to later. Here each file gets a
 * person (the same name twice is one person: their camera and their mic) and
 * what it is, guessed from the file, so the take arrives with per-person
 * layouts, follow-the-speaker and a transcript with real names.
 */

const ROLES: MultitrackRole[] = ['camera', 'mic', 'sync'];
const ROLE_HINT: Record<MultitrackRole, string> = {
  camera: 'Picture and sound',
  mic: 'Sound only',
  sync: 'Used to line the others up (a call recording that heard everyone), not kept in the take',
};

export function MultitrackFiles({ names, plan, disabled, onChange }: { names: string[]; plan: PlannedFile[]; disabled: boolean; onChange: (n: number, p: Partial<PlannedFile>) => void }) {
  const people = Array.from(new Set(plan.map((p) => p.person.trim()).filter(Boolean)));
  return (
    <div className="space-y-2">
      <datalist id="multitrack-people">{people.map((p) => <option key={p} value={p} />)}</datalist>
      {plan.map((p, n) => (
        <div key={`${names[n]}-${n}`} className="grid grid-cols-1 gap-2 rounded-[14px] bg-[#F6F7F8] p-3 sm:grid-cols-[minmax(0,1fr)_150px_130px] sm:items-center">
          <span className="min-w-0 truncate text-[14px] font-medium" title={names[n]}>{names[n]}</span>
          <input value={p.person} disabled={disabled} list="multitrack-people" onChange={(e) => onChange(n, { person: e.target.value })}
            aria-label={`Who is in ${names[n]}`} placeholder="Person" className={`${INPUT} py-1.5 text-[14px]`} />
          <select value={p.role} disabled={disabled} onChange={(e) => onChange(n, { role: e.target.value as MultitrackRole })}
            aria-label={`What ${names[n]} is`} title={ROLE_HINT[p.role]} className={`${INPUT} py-1.5 text-[14px]`}>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        </div>
      ))}
      <p className="text-[13px] text-[#6B6F76]">Files are lined up by their sound. Give a person&rsquo;s camera and mic the same name. If the mics never heard each other (everyone in a different place), add the call recording as Sync only.</p>
    </div>
  );
}
