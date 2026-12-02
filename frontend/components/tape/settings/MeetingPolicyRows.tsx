'use client';

import { useState } from 'react';
import { Lock } from 'lucide-react';
import { BTN_DANGER_SM, BTN_SECONDARY, INPUT, SEGMENT, SEGMENTED } from '../ui';
import { changeLine, retentionLabel, retentionShortens, RETENTION_CHOICES, type AuditRow } from '@/lib/meeting/policy';
import { Group, Row, Switch } from './parts';

/**
 * The controls of Settings > Meeting rules (MeetingPolicySection.tsx). Patterns:
 * - Zoom's admin settings: a member sees each rule with a lock and who set
 *   it, never a control that silently does nothing.
 * - Slack's message retention: shortening asks first and says exactly what
 *   is deleted now; lengthening or "until deleted" saves at once.
 * - Slack/Google Workspace audit logs: who changed which rule, from what to
 *   what, newest first.
 */

/** A rule a member cannot change: its value with a lock. */
export function Locked({ value }: { value: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[14px] font-medium" title="Set by the workspace owner or an admin">
      <Lock size={14} aria-hidden className="text-[#4A4E55]" />{value}
      <span className="sr-only">(set by an admin)</span>
    </span>
  );
}

/** Two or three choices as a segmented row, or the chosen one locked. */
export function Choice<T extends string>({ label, value, choices, canManage, onChange }: {
  label: string; value: T; choices: ReadonlyArray<[T, string]>; canManage: boolean; onChange: (v: T) => void;
}) {
  if (!canManage) return <Locked value={choices.find(([v]) => v === value)?.[1] ?? value} />;
  return (
    <div role="radiogroup" aria-label={label} className={`${SEGMENTED} flex-wrap`}>
      {choices.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => { if (v !== value) onChange(v); }} className={`${SEGMENT} !px-3 !text-[13px]`}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** A switch, or On / Off locked. */
export function OnOff({ label, on, canManage, onChange }: { label: string; on: boolean; canManage: boolean; onChange: (v: boolean) => void }) {
  return canManage ? <Switch label={label} on={on} onChange={onChange} /> : <Locked value={on ? 'On' : 'Off'} />;
}

/** "Keep meetings": a shorter period asks first, because it deletes meetings now. */
export function RetentionRow({ days, canManage, onSave }: { days: number | null; canManage: boolean; onSave: (d: number | null) => void }) {
  const [pending, setPending] = useState<number | null | undefined>(undefined);
  const hint = 'Ended meetings are deleted after this long: transcript, notes, follow-up, assistant questions, what people kept in memory from them and the agent\'s actions. Meetings still running are never deleted.';
  if (!canManage) return <Row title="Keep meetings" hint={hint}><Locked value={retentionLabel(days)} /></Row>;
  const pick = (raw: string) => {
    const next = raw === 'keep' ? null : Number(raw);
    if (retentionShortens(days, next)) setPending(next); else { setPending(undefined); onSave(next); }
  };
  return (
    <Row stack title="Keep meetings" hint={hint}>
      <select aria-label="Keep meetings" value={pending === undefined ? String(days ?? 'keep') : String(pending ?? 'keep')} onChange={(e) => pick(e.target.value)} className={`${INPUT} !w-auto`} data-testid="policy-retention">
        {RETENTION_CHOICES.map((d) => <option key={String(d)} value={String(d ?? 'keep')}>{retentionLabel(d)}</option>)}
      </select>
      {pending !== undefined && pending !== null && (
        <div role="alert" className="space-y-3 rounded-[16px] border-[1.5px] border-black bg-[#F6F7F8] p-4" data-testid="policy-retention-confirm">
          <p className="text-[14px]">
            Meetings in this workspace that ended more than {retentionLabel(pending)} ago are deleted now, with their notes, questions and memory. This cannot be undone.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setPending(undefined)} className={BTN_SECONDARY}>Keep {retentionLabel(days).toLowerCase()}</button>
            <button type="button" onClick={() => { onSave(pending); setPending(undefined); }} className={BTN_DANGER_SM}>Delete older meetings</button>
          </div>
        </div>
      )}
    </Row>
  );
}

const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Owners and admins: the last changes, newest first. */
export function AuditList({ rows }: { rows: AuditRow[] }) {
  return (
    <Group title="Changes to these rules">
      {rows.length === 0
        ? <p className="px-5 py-4 text-[14px] text-[#4A4E55]">No changes yet. Every change is listed here with who made it.</p>
        : rows.map((r) => (
          <div key={r.id} className="px-5 py-3" data-testid="policy-audit-row">
            <p className="text-[14px]"><span className="font-medium">{r.by}</span> <span className="text-[#4A4E55]">· {when(r.at)}</span></p>
            <ul className="mt-0.5 text-[14px] text-[#2B2E33]">{r.changes.map((c) => <li key={c.key}>{changeLine(c)}</li>)}</ul>
          </div>
        ))}
    </Group>
  );
}
