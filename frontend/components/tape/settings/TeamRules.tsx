'use client';

import { useState } from 'react';
import { setTeamRules, type MemberPage } from '@/lib/workspaces/api';
import { Group, Row, Switch } from './parts';

/**
 * Team rules under the people list. One rule for now: "Require approval
 * before downloading the final" (Frame.io's and Filestage's approval gates).
 * Owners and admins switch it; everyone else sees it, read only, so they know
 * why a download asks for approval. Saves at once, like the rest of Settings.
 */
export function TeamRules({ page, onSaved }: { page: MemberPage; onSaved: (requireApproval: boolean) => void }) {
  const on = Boolean(page.settings?.requireApproval);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const hint = 'When on, an export can be downloaded once it is approved. Owners and admins, and the people asked to approve it, can always download.';
  const change = async (next: boolean) => {
    setBusy(true); setProblem('');
    const r = await setTeamRules(page.workspace.id, { requireApproval: next });
    setBusy(false);
    if (!r.ok) { setProblem(r.message); return; }
    onSaved(r.body.settings.requireApproval);
  };
  return (
    <div className="space-y-2" data-testid="team-rules">
      <Group title="Team rules">
        <Row title="Require approval before downloading the final" hint={hint}>
          {page.you.canManage
            ? <span aria-busy={busy}><Switch label="Require approval before downloading the final" on={on} onChange={(v) => void change(v)} /></span>
            : <span className="text-[14px] font-medium" data-testid="team-rule-state">{on ? 'On' : 'Off'}</span>}
        </Row>
      </Group>
      {problem && <p role="status" className="text-[14px] text-black">{problem}</p>}
    </div>
  );
}
