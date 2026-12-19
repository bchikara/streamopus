'use client';

import type { ReactNode } from 'react';
import { useApiData } from '@/lib/net/useApiData';
import { loadPerson, type UserDetail } from '@/lib/admin/adminApi';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { CHIP, LIST_CARD } from '../ui';
import { PersonActions } from './PersonActions';
import { AuditTable } from './AuditPane';

/**
 * One account in the console, in Stripe's customer-page order: who it is and
 * its state, the actions, then plan and usage, workspaces, recent sessions,
 * posts, reports and support tickets, and the account's audit trail. Dense
 * tables, no cards inside cards.
 */

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const hours = (s: number) => `${(s / 3600).toFixed(1)} h`;
const gb = (b: number) => `${(b / 1e9).toFixed(2)} GB`;

function Section({ title, children, empty }: { title: string; children: ReactNode; empty?: boolean }) {
  return (
    <section className="space-y-2">
      <h3 className="text-[13px] font-semibold uppercase tracking-wide text-[#4A4E55]">{title}</h3>
      {empty ? <p className="text-[14px] text-[#6B6F76]">None.</p> : children}
    </section>
  );
}

function Rows({ rows }: { rows: Array<{ key: string; cells: ReactNode[] }> }) {
  return (
    <div className={LIST_CARD}>
      {rows.map((r) => <div key={r.key} className="flex flex-wrap gap-x-4 gap-y-1 px-3 py-2 text-[14px]">{r.cells.map((c, i) => <span key={i} className={i === 0 ? 'min-w-0 flex-1 font-medium' : 'text-[#4A4E55]'}>{c}</span>)}</div>)}
    </div>
  );
}

function Head({ u }: { u: UserDetail }) {
  const a = u.account;
  return (
    <header className="space-y-1">
      <h2 className="font-tape-display text-[24px] font-semibold">{a.name || a.email}</h2>
      <p className="text-[14px] text-[#4A4E55]">{a.email} · <span className="font-mono">{a.id}</span> · joined {day(a.createdAt)}</p>
      <div className="flex flex-wrap gap-2">
        <span className={CHIP}>{a.provider}</span>
        <span className={CHIP}>{a.emailVerified ? 'email verified' : 'email not verified'}</span>
        <span className={CHIP}>plan {u.plan.effective}{u.plan.comp ? ` (comp ${u.plan.comp.plan})` : ''}</span>
        {u.strikes > 0 && <span className={CHIP}>{u.strikes} DMCA strike{u.strikes === 1 ? '' : 's'}</span>}
        {a.suspension && <span className="rounded-full bg-[#FF3B1F] px-2.5 py-0.5 text-[12px] font-semibold text-white">Suspended {day(a.suspension.at)} ({a.suspension.reason})</span>}
        {a.twoStep && <span className="rounded-full bg-white px-2.5 py-0.5 text-[12px] font-medium text-[#4A4E55] ring-1 ring-[#E3E5E8]">Two-step on since {day(a.twoStep.since)}</span>}
      </div>
    </header>
  );
}

function Body({ u }: { u: UserDetail }) {
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Section title="Plan and usage">
        <Rows rows={[
          { key: 'p', cells: ['Plan', `stored ${u.plan.stored}`, `effective ${u.plan.effective}`, u.plan.subscription ? `Stripe ${u.plan.subscription.status} ${u.plan.subscription.plan ?? ''}` : 'no subscription', u.plan.billingReady ? 'billing set up' : 'billing not set up'] },
          ...(u.plan.comp ? [{ key: 'c', cells: ['Comp', u.plan.comp.plan, u.plan.comp.until ? `until ${day(u.plan.comp.until)}` : '', u.plan.comp.note] }] : []),
          { key: 'ai', cells: [`AI (${u.usage.period})`, `${hours(u.usage.ai.usedSeconds)} of ${hours(u.usage.ai.limitSeconds)}`] },
          { key: 'st', cells: ['Streaming', `${hours(u.usage.stream.usedSeconds)} of ${hours(u.usage.stream.limitSeconds)}`] },
          { key: 'sg', cells: ['Storage', `${gb(u.usage.storage.usedBytes)} of ${gb(u.usage.storage.limitBytes)}`, u.usage.enforced ? 'limits enforced' : 'limits not enforced'] },
          { key: 'k', cells: ['API keys', String(u.apiKeys)] },
        ]} />
      </Section>
      <Section title="Workspaces" empty={!u.workspaces.length}><Rows rows={u.workspaces.map((w) => ({ key: w.id, cells: [w.name, w.role, `${w.members} member${w.members === 1 ? '' : 's'}`, w.personal ? 'personal' : 'team'] }))} /></Section>
      <Section title="Recent sessions" empty={!u.sessions.length}><Rows rows={u.sessions.map((s) => ({ key: s.id, cells: [s.name, s.status, day(s.createdAt)] }))} /></Section>
      <Section title="Posts" empty={!u.posts.length}><Rows rows={u.posts.map((p) => ({ key: p.id, cells: [`${p.platform} · ${p.account}`, p.hold ? `${p.status} (held: ${p.hold})` : p.status, day(p.scheduledAt), p.error] }))} /></Section>
      <Section title="Reports about this account" empty={!u.reports.length}><Rows rows={u.reports.map((r) => ({ key: r.id, cells: [r.target.label, r.reason, r.status, day(r.createdAt)] }))} /></Section>
      <Section title="Copyright notices" empty={!u.dmca.length}><Rows rows={u.dmca.map((c) => ({ key: c.id, cells: [c.work, c.status, c.strike ? 'strike' : '', day(c.createdAt)] }))} /></Section>
      <Section title="Support tickets" empty={!u.tickets.length}><Rows rows={u.tickets.map((t) => ({ key: t.id, cells: [t.preview || '(no text)', t.status, `${t.messages} messages`, day(t.updatedAt)] }))} /></Section>
    </div>
  );
}

export function PersonDetail({ id }: { id: string }) {
  const { data, error, retry } = useApiData(`admin-person:${id}`, () => loadPerson(id));
  if (error && !data) return <LoadFailed error={error} what="this account" onRetry={retry} missing="No account with that id." />;
  if (!data) return <RowsSkeleton label="Loading the account" />;
  return (
    <div className="space-y-6" data-testid="admin-person">
      <Head u={data.user} />
      <PersonActions u={data.user} isStaff={data.isStaff} onChanged={retry} />
      <Body u={data.user} />
      <Section title="Staff actions on this account" empty={!data.audit.length}><AuditTable rows={data.audit} people={{}} /></Section>
    </div>
  );
}
