'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useApiData } from '@/lib/net/useApiData';
import { loadWorkspaces, type WorkspaceSummary } from '@/lib/workspaces/api';
import { getBranding, type Branding } from '@/lib/whiteLabel/api';
import type { Result } from '@/lib/developer/api';
import { LoadFailed } from '../../states/LoadFailed';
import { LinesSkeleton } from '../../states/Skeleton';
import { ConfirmIdentity, useSudo } from '../developer/ConfirmIdentity';
import { BTN_SECONDARY } from '../../ui';
import { WhiteLabelCard } from './WhiteLabelCard';
import { CustomDomainCard } from './CustomDomainCard';

/**
 * Settings > White label and domain (adv-white-label, adv-cdn-custom), owners
 * and admins. Two white cards on one page, no wizard: Vimeo's and Wistia's
 * "hide our logo, use yours" switch with the look taken from the team's brand
 * kit (Livestorm and Riverside keep it on their top plan the same way), and
 * Vercel's and Netlify's domain row: the exact records to copy in a
 * Type/Name/Value table, a status per record, and "Check again" in place.
 * DNS that has not shown yet is a calm line, never an error. Adding,
 * checking and removing a domain ask for the password in place (sudo).
 */

export interface BrandingActions {
  ws: string;
  /** Runs a call (it may need the password); on success the page shows the new state. */
  act: (call: (password?: string) => Promise<Result<Branding>>) => Promise<boolean>;
  busy: boolean;
}

function useActions(ws: string, setState: (b: Branding) => void) {
  const sudo = useSudo();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [pending, setPending] = useState<((password?: string) => Promise<Result<Branding>>) | null>(null);
  const act = useCallback(async (call: (password?: string) => Promise<Result<Branding>>): Promise<boolean> => {
    setBusy(true); setProblem('');
    const r = await sudo.run(call);
    setBusy(false);
    if (!r) { setPending(() => call); return false; }
    setPending(null);
    if (r.ok) { setState(r.value); return true; }
    setProblem(r.message);
    return false;
  }, [sudo, setState]);
  const confirm = useCallback(() => { if (pending) void act(pending); }, [pending, act]);
  return { a: { ws, act, busy } as BrandingActions, sudo, confirm, problem };
}

function PlanNote({ note }: { note: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] bg-[#F6F7F8] px-5 py-4" data-testid="white-label-plan">
      <p className="text-[15px] text-[#2B2E33]">{note} You can look around; nothing changes until the plan does.</p>
      <Link href="/dashboard/settings?s=plan" className={BTN_SECONDARY}>See plans</Link>
    </div>
  );
}

function BrandingPage({ ws }: { ws: WorkspaceSummary }) {
  const data = useApiData(`branding:${ws.id}`, async () => { const r = await getBranding(ws.id); if (!r.ok) throw new Error(r.message); return r.value; });
  const [state, setState] = useState<Branding | null>(null);
  useEffect(() => { if (data.data) setState(data.data); }, [data.data]);
  const { a, sudo, confirm, problem } = useActions(ws.id, setState);
  if (data.error && !state) return <LoadFailed error={data.error} what="white label and domain" onRetry={data.retry} />;
  if (!state) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading white label and domain" lines={5} /></div>;
  return (
    <div className="space-y-8" data-testid="white-label-settings">
      {state.planNote && <PlanNote note={state.planNote} />}
      <ConfirmIdentity sudo={sudo} onConfirm={confirm} busy={a.busy} back="/dashboard/settings?s=white-label" what="To change your domain" />
      {problem && <p role="alert" className="rounded-[12px] border-[1.5px] border-[#FF3B1F] bg-white px-3 py-2 text-[14px] text-black">{problem}</p>}
      <WhiteLabelCard s={state} a={a} />
      <CustomDomainCard s={state} a={a} />
      <p className="text-[13px] text-[#6B6F76]">Every change here is in the audit log.</p>
    </div>
  );
}

export function WhiteLabelSection() {
  const list = useApiData('workspaces', loadWorkspaces);
  if (list.error && !list.data) return <LoadFailed error={list.error} what="your workspace" onRetry={list.retry} />;
  if (!list.data) return null;
  const ws = list.data.workspaces.find((w) => w.id === list.data!.current);
  if (!ws) return null;
  if (ws.role !== 'owner' && ws.role !== 'admin') return <p className="rounded-[20px] bg-[#F6F7F8] px-5 py-4 text-[15px] text-[#4A4E55]">Only the workspace owner and admins can change white label and domains.</p>;
  return <BrandingPage key={ws.id} ws={ws} />;
}
