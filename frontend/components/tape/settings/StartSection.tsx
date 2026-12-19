'use client';

import { useState } from 'react';
import { BTN_SECONDARY, SEGMENT, SEGMENTED } from '../ui';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { COMPANY, COMPANY_LABEL, MAKING, MAKING_LABEL, defaultsFor, type Answers, type Company, type Making } from '@/lib/onboarding/defaults';
import { showChecklist } from '@/lib/onboarding/checklist';
import { saveOnboarding, useApplyDefaults, useOnboarding } from '@/lib/onboarding/useOnboarding';
import { asLoadError } from '@/lib/net/loadError';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { Group, Row } from './parts';

/**
 * Settings > What you make: the two start questions, changeable any time,
 * and the Getting started list brought back after it was hidden. A change
 * also sets the countdown and camera quality on this computer, and says so.
 */

function Pick<T extends string>({ label, options, labels, value, onPick }: { label: string; options: readonly T[]; labels: Record<T, { title: string }>; value: T | null; onPick: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} className={`${SEGMENTED} flex-wrap`}>
      {options.map((o, i) => (
        <button key={o} type="button" role="radio" aria-checked={value === o} tabIndex={value === o || (value === null && i === 0) ? 0 : -1} onClick={() => onPick(o)} className={SEGMENT}>{labels[o].title}</button>
      ))}
    </div>
  );
}

export function StartSection() {
  const ob = useOnboarding();
  const apply = useApplyDefaults();
  const [note, setNote] = useState<string | null>(null);
  const [draft, setDraft] = useState<Partial<Answers>>({});
  if (!ob.data && ob.error) return <LoadFailed error={asLoadError(ob.error)} what="your answers" onRetry={ob.retry} />;
  if (!ob.data) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading your answers" lines={3} /></div>;
  const answers = ob.data.answers;

  const change = async (next: Partial<Answers>) => {
    const making = next.making ?? draft.making ?? answers?.making;
    const company = next.company ?? draft.company ?? answers?.company;
    setDraft({ making, company });
    if (!making || !company) { setNote('Pick the other answer too.'); return; }
    const saved = await saveOnboarding({ making, company });
    if (!saved?.answers) { setNote('Could not save that. Try again.'); return; }
    apply(saved.answers);
    const d = defaultsFor(saved.answers);
    setNote(`Saved. On this computer: ${d.countdownSec ? `${d.countdownSec} second countdown` : 'no countdown'}, camera at ${d.videoQuality}.`);
  };
  const hidden = ob.data.checklistDismissed;

  return (
    <div className="space-y-8">
      <Group>
        <Row stack title="What are you making?" hint="Sets what home leads with and the template a first setup starts from.">
          <Pick<Making> label="What are you making?" options={MAKING} labels={MAKING_LABEL} value={draft.making ?? answers?.making ?? null} onPick={(making) => void change({ making })} />
        </Row>
        <Row stack title="Solo or with guests?" hint="Solo hides the guest link and Crew on home. Inviting stays in the command menu.">
          <Pick<Company> label="Solo or with guests?" options={COMPANY} labels={COMPANY_LABEL} value={draft.company ?? answers?.company ?? null} onPick={(company) => void change({ company })} />
        </Row>
      </Group>
      <p role="status" className="text-[14px] text-[#4A4E55]">{note ?? ''}</p>
      {hidden && (
        <Group>
          <Row title="Getting started" hint="The four-step list in the top bar that ticks itself off as you record, get clips, publish and invite.">
            <button type="button" className={BTN_SECONDARY} onClick={() => void saveOnboarding({ showChecklist: true }).then((s) => setNote(s ? (showChecklist(s) ? 'Getting started is back in the top bar.' : 'Every step is already done.') : 'Could not save that. Try again.'))}>Show it again</button>
          </Row>
        </Group>
      )}
    </div>
  );
}
