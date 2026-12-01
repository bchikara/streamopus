'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Plus, Webhook } from 'lucide-react';
import { BTN_DANGER_SM, BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, FOCUS_INSET, LIST_CARD } from '../../ui';
import { Switch } from '../parts';
import { EmptyState } from '../../states/EmptyState';
import { LinesSkeleton } from '../../states/Skeleton';
import { deleteEndpoint, getDeliveries, getWebhooks, patchEndpoint, rollEndpointSecret, sendTestEvent, type Hooks } from '@/lib/developer/api';
import { deliveryLine, endpointLine, EVENT_LABEL, type DeliveryView, type EndpointView } from '@/lib/developer/view';
import { EndpointDialog } from './EndpointDialog';
import { SecretOnce } from './SecretOnce';
import { ConfirmIdentity, useSudo } from './ConfirmIdentity';

/**
 * Webhook endpoints. Stripe's webhooks page: one row per endpoint with its
 * health in one calm line (red only when it is actually failing), opened in
 * place to show its events, the delivery log with each attempt's answer,
 * Send test event (the result lands in the log, no dialog), roll the secret
 * (shown once, after sudo mode: ConfirmIdentity), turn off or on, and Remove asked once inline. Only owners and
 * admins manage webhooks; everyone else gets one line saying so.
 */

function Log({ endpointId, version }: { endpointId: string; version: number }) {
  const [rows, setRows] = useState<DeliveryView[] | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let alive = true;
    const load = () => void getDeliveries(endpointId).then((r) => { if (!alive) return; if (r.ok) { setRows(r.value); setProblem(''); } else setProblem(r.message); });
    load();
    // Refresh while a delivery is still on its way, so a test send's answer appears by itself.
    const t = setInterval(load, 4000);
    return () => { alive = false; clearInterval(t); };
  }, [endpointId, version]);
  if (problem) return <p className="text-[13px] text-[#4A4E55]">{problem}</p>;
  if (!rows) return <LinesSkeleton label="Loading deliveries" lines={2} />;
  if (!rows.length) return <p className="text-[13px] text-[#6B6F76]">Nothing sent yet. Send a test event to try the endpoint.</p>;
  const now = Date.now();
  return (
    <ul className="divide-y divide-[#E3E5E8] rounded-[12px] border border-[#E3E5E8]" aria-label="Recent deliveries">
      {rows.slice(0, 20).map((d) => (
        <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[13px]">
          <span className="font-mono">{d.eventType}</span>
          <span className={d.status === 'failed' ? 'text-[#FF3B1F]' : 'text-[#4A4E55]'}>{deliveryLine(d, now)}</span>
          <span className="text-[#6B6F76]">{new Date(d.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
        </li>
      ))}
    </ul>
  );
}

function Actions({ e, onChanged, onSecret, onTested }: { e: EndpointView; onChanged: () => void; onSecret: (s: string) => void; onTested: () => void }) {
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState('');
  const [rolling, setRolling] = useState(false);
  const sudo = useSudo();
  const run = async (p: Promise<{ ok: boolean; message?: string }>, after: () => void) => {
    const r = await p;
    if (r.ok) { setProblem(''); after(); } else setProblem(r.message ?? 'That did not work. Try again.');
  };
  const roll = async () => {
    setRolling(true);
    const r = await sudo.run((password) => rollEndpointSecret(e.id, password));
    setRolling(false);
    if (!r) return;
    if (r.ok) { setProblem(''); onSecret(r.value.secret); onChanged(); } else setProblem(r.message);
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BTN_SECONDARY} onClick={() => { void run(sendTestEvent(e.id), onTested); }}>Send test event</button>
        <button type="button" className={BTN_SECONDARY} disabled={rolling} onClick={() => { void roll(); }}>New signing secret</button>
        {asking ? (
          <span className="flex items-center gap-2">
            <span className="text-[14px]">Remove?</span>
            <button type="button" className={BTN_DANGER_SM} onClick={() => { void run(deleteEndpoint(e.id), onChanged); }}>Remove</button>
            <button type="button" className={BTN_SECONDARY} autoFocus onClick={() => setAsking(false)}>Keep</button>
          </span>
        ) : <button type="button" className={BTN_SECONDARY} onClick={() => setAsking(true)}>Remove</button>}
      </div>
      <ConfirmIdentity sudo={sudo} busy={rolling} onConfirm={() => { void roll(); }} />
      {problem && <p role="alert" className="text-[13px] text-[#FF3B1F]">{problem}</p>}
    </div>
  );
}

function EndpointRow({ e, onChanged }: { e: EndpointView; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const health = endpointLine(e, Date.now());
  const toggle = async (on: boolean) => { const r = await patchEndpoint(e.id, { enabled: on }); if (r.ok) onChanged(); };
  return (
    <li data-testid="webhook-row">
      <div className="flex items-center gap-3 px-5 py-4">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`flex min-w-0 flex-1 items-start gap-2 rounded-[10px] text-left ${FOCUS_INSET}`}>
          <ChevronDown size={18} aria-hidden className={`mt-0.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
          <span className="min-w-0">
            <span className="block break-all text-[15px] font-medium">{e.url}</span>
            {e.description && <span className="block text-[13px] text-[#4A4E55]">{e.description}</span>}
            <span className={`block text-[13px] ${health.problem ? 'text-[#FF3B1F]' : 'text-[#6B6F76]'}`}>{health.text}</span>
          </span>
        </button>
        <Switch label={`Send events to ${e.url}`} on={e.enabled} onChange={(v) => { void toggle(v); }} />
      </div>
      {open && (
        <div className="space-y-4 border-t border-[#E3E5E8] px-5 py-4">
          <div className="flex flex-wrap gap-1.5">{e.events.map((ev) => <span key={ev} className={CHIP} title={EVENT_LABEL[ev]}>{ev}</span>)}</div>
          <p className="text-[13px] text-[#6B6F76]">Signing secret ends in <code className="font-mono">{e.secretLast4}</code>.</p>
          {secret && <SecretOnce label="New signing secret" value={secret} note="The old secret stopped working. Update your endpoint; this one is shown once." />}
          <Actions e={e} onChanged={onChanged} onSecret={setSecret} onTested={() => setVersion((v) => v + 1)} />
          <Log endpointId={e.id} version={version} />
        </div>
      )}
    </li>
  );
}

export function Webhooks() {
  const [data, setData] = useState<Hooks | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const reload = useCallback(async () => {
    const r = await getWebhooks();
    if (r.ok) { setData(r.value); setError(''); } else setError(r.message);
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  if (error && !data) return <p role="status" className="text-[15px] text-[#4A4E55]">{error} <button type="button" className="underline" onClick={() => { void reload(); }}>Try again</button></p>;
  if (!data) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading webhooks" lines={3} /></div>;
  const add = <button type="button" className={BTN_PRIMARY_SM} onClick={() => setAdding(true)}><Plus size={16} aria-hidden />Add endpoint</button>;
  return (
    <section className="space-y-3" aria-labelledby="webhooks-h">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 id="webhooks-h" className="text-[15px] font-semibold">Webhooks</h3>
          <p className="text-[14px] text-[#4A4E55]">Cue tells your tools when recordings, transcripts and clips are ready and when posts go out or fail.</p>
        </div>
        {data.canManage && data.endpoints.length > 0 && add}
      </div>
      {!data.canManage
        ? <p className="rounded-[20px] border-[1.5px] border-[#E3E5E8] px-5 py-4 text-[14px] text-[#4A4E55]">Only the workspace owner and admins manage webhooks.</p>
        : data.endpoints.length === 0
          ? <EmptyState icon={<Webhook size={20} />} title="No webhook endpoints" body="Add an address and Cue sends it a signed event each time something you pick happens." action={add} />
          : <ul className={LIST_CARD}>{data.endpoints.map((e) => <EndpointRow key={e.id} e={e} onChanged={() => { void reload(); }} />)}</ul>}
      <EndpointDialog open={adding} events={data.events} onClose={(made) => { setAdding(false); if (made) void reload(); }} />
    </section>
  );
}
