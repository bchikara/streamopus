'use client';

import { useState } from 'react';
import { useApiData } from '@/lib/net/useApiData';
import { loadMeetingPolicy, loadWorkspaces, saveMeetingPolicy } from '@/lib/workspaces/api';
import { ASSISTANT_CHOICES, GUEST_CHOICES, TRANSCRIBE_CHOICES, type MeetingPolicy, type PolicyPage } from '@/lib/meeting/policy';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { Group, Row } from './parts';
import { AuditList, Choice, OnOff, RetentionRow } from './MeetingPolicyRows';

/**
 * Settings > Meeting rules: the workspace's meeting rules (tracker
 * mtg-admin-privacy; enforced by the backend, utils/meetingPolicy.ts).
 * Patterns: Google Workspace admin's Meet settings (one page of org rules
 * that hosts work within, applied from now on) and Zoom's account settings
 * (every member sees what is in force, locked, with who sets it). Grouped the
 * way Otter's and Granola's privacy pages are: who is transcribed, what the
 * AI may do, where things go, how long they stay. Saves at once, like the
 * rest of Settings; the one change that deletes data asks first.
 */

type Patch = Partial<MeetingPolicy>;

function usePolicy() {
  const list = useApiData('workspaces', loadWorkspaces);
  const id = list.data?.current ?? null;
  const q = useApiData<PolicyPage>(id ? `meeting-policy-${id}` : null, () => loadMeetingPolicy(id as string));
  const [line, setLine] = useState('');
  const save = async (patch: Patch) => {
    if (!id || !q.data) return;
    setLine('Saving…');
    const r = await saveMeetingPolicy(id, patch);
    if (!r.ok) { setLine(r.message); if (r.code === 'stale') q.retry(); return; }
    q.setData({ ...q.data, policy: r.body.policy });
    setLine(r.body.purging ? 'Saved. Older meetings are being deleted now.' : 'Saved. Applies to meetings from now on.');
    q.retry();
  };
  return { list, q, line, save };
}

function Rules({ page, save }: { page: PolicyPage; save: (p: Patch) => void }) {
  const p = page.policy;
  const m = page.canManage;
  return (
    <>
      <Group title="Who is transcribed">
        <Row title="Transcription" hint="Which meetings write a live transcript. Off: no audio is ever sent for transcription.">
          <Choice label="Transcription" value={p.transcribe} choices={TRANSCRIBE_CHOICES} canManage={m} onChange={(v) => save({ transcribe: v })} />
        </Row>
        <Row title="People outside this workspace" hint="Join-link guests and accounts that are not members. Not transcribed: their microphone is never sent; everyone else still is.">
          <Choice label="People outside this workspace" value={p.guests} choices={GUEST_CHOICES} canManage={m} onChange={(v) => save({ guests: v })} />
        </Row>
      </Group>
      <Group title="What AI may do">
        <Row title="Meeting assistant" hint="Who may ask the assistant during a meeting. Hosts can turn it off or keep it to themselves within this.">
          <Choice label="Meeting assistant" value={p.assistant} choices={ASSISTANT_CHOICES} canManage={m} onChange={(v) => save({ assistant: v })} />
        </Row>
        <Row title="AI writing" hint="Notes, follow-up drafts, assistant answers and memory facts written by an AI service. Off: meeting text is never sent to one; notes are read from the transcript by rules.">
          <OnOff label="AI writing" on={p.aiWriting} canManage={m} onChange={(v) => save({ aiWriting: v })} />
        </Row>
        <Row title="Meeting memory" hint="People may keep a meeting's notes in their private memory and get a brief next time. Off: nothing new is kept; what people kept stays until they forget it.">
          <OnOff label="Meeting memory" on={p.memory} canManage={m} onChange={(v) => save({ memory: v })} />
        </Row>
      </Group>
      <Group title="Where follow-up work goes">
        <Row title="Linear" hint="Action items become issues in a person's own Linear, after they approve."><OnOff label="Linear" on={p.tools.linear} canManage={m} onChange={(v) => save({ tools: { ...p.tools, linear: v } })} /></Row>
        <Row title="Slack" hint="The host posts the recap to the channel they picked."><OnOff label="Slack" on={p.tools.slack} canManage={m} onChange={(v) => save({ tools: { ...p.tools, slack: v } })} /></Row>
        <Row title="Jira" hint="Action items become issues in a person's own Jira project, after they approve."><OnOff label="Jira" on={p.tools.jira !== false} canManage={m} onChange={(v) => save({ tools: { ...p.tools, jira: v } })} /></Row>
        <Row title="Asana" hint="Action items become tasks in a person's own Asana, after they approve."><OnOff label="Asana" on={p.tools.asana !== false} canManage={m} onChange={(v) => save({ tools: { ...p.tools, asana: v } })} /></Row>
        <Row title="Notion" hint="The host adds the recap to a Notion page or database they shared with Cue."><OnOff label="Notion" on={p.tools.notion !== false} canManage={m} onChange={(v) => save({ tools: { ...p.tools, notion: v } })} /></Row>
        <Row title="Google Calendar" hint="The host drafts the next meeting as a tentative event, only when they approve it."><OnOff label="Google Calendar" on={p.tools['google-calendar'] !== false} canManage={m} onChange={(v) => save({ tools: { ...p.tools, 'google-calendar': v } })} /></Row>
        <Row title="Autopilot" hint="People who turned autopilot on for a tool may let it run when a meeting ends. Off: every action waits for a click."><OnOff label="Autopilot" on={p.autopilot} canManage={m} onChange={(v) => save({ autopilot: v })} /></Row>
      </Group>
      <Group title="Sharing and keeping">
        <Row title="Share by link" hint="Hosts may share a meeting's notes and transcript with teammates by link. Off: links stop opening; people already added keep reading.">
          <OnOff label="Share by link" on={p.shareByLink} canManage={m} onChange={(v) => save({ shareByLink: v })} />
        </Row>
        <RetentionRow days={p.retentionDays} canManage={m} onSave={(d) => save({ retentionDays: d })} />
      </Group>
    </>
  );
}

export function MeetingPolicySection() {
  const { list, q, line, save } = usePolicy();
  if (list.error && !list.data) return <LoadFailed error={list.error} what="your workspace" onRetry={list.retry} />;
  if (q.error && !q.data) return <LoadFailed error={q.error} what="the meeting rules" onRetry={q.retry} />;
  const page = q.data;
  const name = list.data?.workspaces.find((w) => w.current)?.name ?? 'This workspace';
  if (!page) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading the meeting rules" lines={5} /></div>;
  return (
    <div className="space-y-6" data-testid="meeting-policy">
      <p className="text-[15px] text-[#4A4E55]">
        <span className="font-medium text-black">{name}</span>
        {page.canManage
          ? ' · rules for every meeting held in this workspace. Hosts choose within them. Changes apply to meetings from now on.'
          : ' · the rules in force for meetings here. The owner and admins set them.'}
      </p>
      {line && <p role="status" className="text-[14px]" data-testid="meeting-policy-status">{line}</p>}
      <Rules page={page} save={(p) => void save(p)} />
      <p className="text-[14px] text-[#4A4E55]">Everyone in a meeting is told what is on when they arrive. Meeting content is never used to train AI models.</p>
      {page.canManage && <AuditList rows={page.audit} />}
    </div>
  );
}
