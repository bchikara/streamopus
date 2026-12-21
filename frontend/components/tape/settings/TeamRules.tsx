'use client';

import { useState } from 'react';
import Link from 'next/link';
import { setTeamRules, type MemberPage, type TeamRuleSet } from '@/lib/workspaces/api';
import { Group, Row, Switch } from './parts';

/**
 * Team rules under the people list: "Require approval before downloading the
 * final" (Frame.io's and Filestage's approval gates), and two-step sign-in
 * (GitHub's and Slack's "Require two-factor authentication" org setting):
 * required for all members, and optionally asked after Google/GitHub too.
 * Owners and admins switch them; everyone else sees them, read only, so they
 * know why a download asks for approval or why they are asked to set up
 * two-step. Saves at once, like the rest of Settings. Owners and admins see
 * who has not set up two-step yet.
 */

type Key = keyof TeamRuleSet;
const RULES: Array<{ key: Key; title: string; hint: string }> = [
  { key: 'requireApproval', title: 'Require approval before downloading the final', hint: 'When on, an export can be downloaded once it is approved. Owners and admins, and the people asked to approve it, can always download.' },
  // Canva's design approval: nothing publishes until approved; posts wait in Publish > Posts with Approve in place.
  { key: 'requirePostApproval', title: 'Require approval before posting', hint: 'When on, posts made by editors, and every autopilot post, wait in Publish > Posts until an owner, an admin or the person asked approves them. Turning it off sends waiting posts on.' },
  { key: 'requireTwoStep', title: 'Require two-step for all members', hint: 'Members without two-step sign-in cannot open this workspace\'s work until they turn it on in Sign-in & security. Turn it on for yourself first.' },
  { key: 'askAfterSocial', title: 'Ask for the code after Google or GitHub sign-in', hint: 'Members with two-step give a code even when they sign in with Google or GitHub.' },
];

export function TeamRules({ page, onSaved }: { page: MemberPage; onSaved: (settings: TeamRuleSet) => void }) {
  const rules: TeamRuleSet = { requireApproval: false, ...page.settings };
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const change = async (key: Key, next: boolean) => {
    setBusy(true); setProblem('');
    const r = await setTeamRules(page.workspace.id, { [key]: next });
    setBusy(false);
    if (!r.ok) { setProblem(r.message); return; }
    onSaved(r.body.settings);
  };
  const missing = (page.withoutTwoStep ?? []).map((id) => page.members.find((m) => m.userId === id)?.name).filter(Boolean);
  return (
    <div className="space-y-2" data-testid="team-rules">
      <Group title="Team rules">
        {RULES.map((rule) => (
          <Row key={rule.key} title={rule.title} hint={rule.hint}>
            {page.you.canManage
              ? <span aria-busy={busy}><Switch label={rule.title} on={Boolean(rules[rule.key])} onChange={(v) => void change(rule.key, v)} /></span>
              : <span className="text-[14px] font-medium" data-testid={`team-rule-state-${rule.key}`}>{rules[rule.key] ? 'On' : 'Off'}</span>}
          </Row>
        ))}
        {page.you.canManage && rules.requireTwoStep && missing.length > 0 && (
          <p className="px-5 py-3 text-[14px] text-[#4A4E55]" data-testid="two-step-missing">
            Not set up yet: {missing.join(', ')}. They see a note asking them to turn it on.
          </p>
        )}
      </Group>
      {problem && <p role="status" className="text-[14px] text-black">{problem} {problem.includes('yourself first') && <Link href="/dashboard/settings?s=security" className="font-semibold underline">Open Sign-in & security</Link>}</p>}
    </div>
  );
}
