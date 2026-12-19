'use client';

import { useState } from 'react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP } from '@/components/tape/ui';
import { studioSourcesLine } from '@/lib/alerts/sourceStatus';
import { ALERT_KINDS, ALERT_KIND_LABEL, formatAmount, type AlertKind } from '@/lib/stage/alerts';
import type { Layer } from '@/lib/stage/scene';
import { Card } from './ShowCards';
import type { AlertLineEvent, StudioAlerts } from './useStudioAlerts';

/**
 * The Show panel's Alerts card. References: Streamlabs' Alert Box "Test
 * Follow / Sub / Donation" buttons and its Recent Events "Pause alerts" and
 * "Skip alert"; StreamElements' activity feed replay. Pattern kept: one press
 * fires a test that goes through the same line as real events (so it waits
 * its turn), the line can be held during a serious moment and the alert on
 * screen dropped at once. Calm states only; nothing here is red.
 */

const TAP = 'min-h-11 max-sm:min-h-14';

function describe(e: AlertLineEvent): string {
  const amount = e.amount !== undefined ? ` ${formatAmount(e.amount, e.currency)}` : '';
  const what = e.kind === 'command' ? ` ${e.message ?? ''}` : amount;
  return `${ALERT_KIND_LABEL[e.kind]}: ${e.name}${what}`;
}

export function AlertsCard({ alerts, layers }: { alerts: StudioAlerts; layers: Layer[] }) {
  const [kind, setKind] = useState<AlertKind>('follow');
  const { line, busy, test, control } = alerts;
  const sourcesLine = studioSourcesLine(alerts.sources);
  const hasLayer = layers.some((l) => l.type === 'alerts' && l.visible);
  const status = line.paused ? 'Paused' : line.playing ? 'Playing' : 'Ready';
  return (
    <Card title="Alerts" status={<span role="status" className={CHIP}>{status}</span>}>
      <div role="radiogroup" aria-label="Test alert kind" className="flex flex-wrap gap-1">
        {ALERT_KINDS.map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
            className={`rounded-full border-[1.5px] border-black px-3 py-1 text-[13px] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black ${kind === k ? 'bg-black text-white' : 'bg-white hover:bg-[#F6F7F8]'}`}>
            {ALERT_KIND_LABEL[k]}
          </button>
        ))}
      </div>
      <button type="button" disabled={busy} onClick={() => void test(kind)} className={`${BTN_PRIMARY_SM} ${TAP} w-full text-[15px]`}>Send test {ALERT_KIND_LABEL[kind].toLowerCase()}</button>
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => void control(line.paused ? 'resume' : 'pause')} className={`${BTN_SECONDARY} ${TAP} flex-1`}>{line.paused ? 'Resume' : 'Pause'}</button>
        <button type="button" disabled={busy || !line.playing} onClick={() => void control('skip')} className={`${BTN_SECONDARY} ${TAP} flex-1`}>Skip</button>
        {line.waiting.length > 0 && <button type="button" disabled={busy} onClick={() => void control('clear')} className={`${BTN_SECONDARY} ${TAP} flex-1`}>Clear</button>}
      </div>
      <div aria-live="polite" className="space-y-1 text-[13px]">
        <p data-alert-now>{line.playing ? <>On screen: <span className="font-medium">{describe(line.playing.event)}</span></> : <span className="text-[#4A4E55]">Nothing on screen</span>}</p>
        {line.waiting.length > 0 && <p className="text-[#4A4E55]">{line.waiting.length} waiting{line.paused ? ' until you resume' : ''}</p>}
      </div>
      {sourcesLine && <p data-alert-sources className={`text-[13px] leading-snug ${sourcesLine.tone === 'fix' ? 'text-[#C42A14]' : 'text-[#4A4E55]'}`}>{sourcesLine.text}</p>}
      {!hasLayer && <p className="text-[13px] leading-snug text-[#4A4E55]">The on-air scene has no Alerts source, so viewers will not see these. Add one in Setups, Edit scenes, Add source, Alerts.</p>}
    </Card>
  );
}
