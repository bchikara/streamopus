'use client';

import { useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, LIST_CARD } from '../ui';
import { LmsPanel } from '../lms/LmsPanel';
import { RemindersEditor } from './RemindersEditor';
import { AudienceSettingsRow, audienceDraftOf, audiencePatchOf, type AudienceDraft } from './AudienceSettingsRow';
import { RecordingPolicyRow, policyDraftOf, policyPatchOf, type PolicyDraft } from './RecordingPolicyRow';
import { WaitingRoomRow, waitingDraftOf, waitingPatchOf, type WaitingDraft } from './WaitingRoomRow';
import { TicketsRow, ticketsDraftOf, ticketsPatchOf, type TicketsDraft } from './TicketsRow';
import { MembersOnlyRow, membersDraftOf, membersPatchOf, useLiveTiers, type MembersDraft } from './MembersOnlyRow';
import { saveSettings, type Choices, type WebinarSettings } from './api';

/**
 * The registration settings, one card per decision (settings rows in white
 * cards, the tape look), saved together with one button. Opening and closing
 * registration is not here: it is the switch at the top of the page and takes
 * effect at once. The page's look, questions, speakers and thank-you are in
 * PageDesigner (with its live preview); CRM sync in CrmSection.
 */

interface Draft extends AudienceDraft, TicketsDraft, WaitingDraft, PolicyDraft, MembersDraft {
  capacity: string; reminderOffsets: number[]; liveEmail: boolean; watchUrl: string;
  replayEnabled: boolean; exportId: string; expiresDays: string; retentionDays: string;
}

const draftOf = (w: WebinarSettings): Draft => ({
  capacity: w.capacity ? String(w.capacity) : '', reminderOffsets: w.reminderOffsets, liveEmail: w.liveEmail, watchUrl: w.watchUrl,
  replayEnabled: w.replay.enabled, exportId: w.replay.exportId ?? '', expiresDays: w.replay.expiresDays ? String(w.replay.expiresDays) : '',
  retentionDays: String(w.retentionDays), ...audienceDraftOf(w.audience), ...ticketsDraftOf(w.tickets), ...waitingDraftOf(w.waitingRoom), ...policyDraftOf(w.recordingPolicy),
  ...membersDraftOf(w.members),
});

const num = (v: string): number | null => (v.trim() && Number(v) >= 1 ? Math.floor(Number(v)) : null);

function patchOf(d: Draft, liveTiers: string[] | null): Record<string, unknown> {
  return {
    capacity: num(d.capacity), reminderOffsets: d.reminderOffsets, liveEmail: d.liveEmail, watchUrl: d.watchUrl.trim(),
    replay: { enabled: d.replayEnabled, exportId: d.exportId || null, expiresDays: num(d.expiresDays) },
    retentionDays: num(d.retentionDays) ?? 30, ...audiencePatchOf(d), ...ticketsPatchOf(d), ...waitingPatchOf(d), ...policyPatchOf(d), ...membersPatchOf(d, liveTiers),
  };
}

function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-2 p-4 sm:p-5">
      <p className="text-[15px] font-semibold">{title}</p>
      {hint && <p className="text-[14px] text-[#4A4E55]">{hint}</p>}
      {children}
    </div>
  );
}

function ReplayRow({ d, set, choices, sessionId, saved }: { d: Draft; set: (p: Partial<Draft>) => void; choices: Choices; sessionId: string; saved: boolean }) {
  const [lms, setLms] = useState(false);
  return (
    <Row title="Replay" hint="After the show, registrants watch the replay on their page and get a Replay is ready email.">
      <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={d.replayEnabled} onChange={(e) => set({ replayEnabled: e.target.checked })} className="h-4 w-4 accent-black" /> Share a replay</label>
      {d.replayEnabled && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-[14px]"><span className="mb-1 block text-[#4A4E55]">Play</span>
            <select value={d.exportId} onChange={(e) => set({ exportId: e.target.value })} className={INPUT}>
              <option value="">The finished show recording</option>
              {choices.exports.map((x) => <option key={x.id} value={x.id}>Export: {x.name}</option>)}
            </select>
          </label>
          <label className="block text-[14px]"><span className="mb-1 block text-[#4A4E55]">Available for (days, empty = no limit)</span>
            <input type="number" min={1} max={365} value={d.expiresDays} onChange={(e) => set({ expiresDays: e.target.value })} className={INPUT} />
          </label>
        </div>
      )}
      {/* Export for LMS (adv-scorm-lms): the replay as a SCORM course; reads the saved replay choice. */}
      <div className="pt-1">
        <button type="button" data-testid="webinar-lms-toggle" aria-expanded={lms} onClick={() => setLms((v) => !v)} className={`${BTN_SECONDARY} px-3 py-1.5 text-[13px]`}>Export for LMS</button>
        {lms && !saved && <p className="mt-1.5 text-[13px] text-[#4A4E55]">Save settings first: the package uses the saved replay.</p>}
        {lms && <LmsPanel source={{ webinar: sessionId }} className="mt-2" />}
      </div>
    </Row>
  );
}

export function RegistrationSettings({ sessionId, settings, choices, onSaved }: { sessionId: string; settings: WebinarSettings; choices: Choices; onSaved: (w: WebinarSettings) => void }) {
  const [d, setD] = useState<Draft>(() => draftOf(settings));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const tiers = useLiveTiers();
  const set = (p: Partial<Draft>) => { setD((prev) => ({ ...prev, ...p })); setNote(null); };
  const save = async () => {
    setBusy(true);
    const r = await saveSettings(sessionId, patchOf(d, tiers ? tiers.map((t) => t.id) : null)).catch(() => 'Could not reach Cue. Try again.');
    if (typeof r === 'string') setNote(r); else { onSaved(r); setD(draftOf(r)); setNote('Saved'); }
    setBusy(false);
  };
  return (
    <div className="space-y-4">
      <div className={LIST_CARD}>
        <TicketsRow d={d} set={set} />
        <MembersOnlyRow d={d} set={set} tiers={tiers} />
        <Row title="Capacity" hint="Registration shows Full once this many people signed up. Empty means no limit.">
          <input type="number" min={1} aria-label="Capacity" value={d.capacity} onChange={(e) => set({ capacity: e.target.value })} className={`${INPUT} max-w-[180px]`} placeholder="No limit" />
        </Row>
        <Row title="Reminders" hint="Emailed to everyone registered who has not turned emails off.">
          <RemindersEditor offsets={d.reminderOffsets} onChange={(reminderOffsets) => set({ reminderOffsets })} />
          <label className="flex items-center gap-2 pt-1 text-[14px]"><input type="checkbox" checked={d.liveEmail} onChange={(e) => set({ liveEmail: e.target.checked })} className="h-4 w-4 accent-black" /> Email &ldquo;We&apos;re live&rdquo; when the stream starts</label>
        </Row>
        <Row title="Where to watch live" hint="A YouTube link plays right on the watch page; any other link becomes a Watch on button.">
          <input type="url" aria-label="Watch link" placeholder="https://www.youtube.com/live/..." value={d.watchUrl} onChange={(e) => set({ watchUrl: e.target.value })} className={INPUT} />
        </Row>
        <AudienceSettingsRow d={d} set={set} />
        <WaitingRoomRow d={d} set={set} audienceChat={d.audienceOn && d.audienceChat} />
        <ReplayRow d={d} set={set} choices={choices} sessionId={sessionId} saved={d.exportId === (settings.replay.exportId ?? '')} />
        <RecordingPolicyRow d={d} onChange={set} />
        <Row title="Keep registrants for" hint="Days after the show, then names, emails and answers are deleted. Exporting the CSV keeps them until you delete the booking.">
          <input type="number" min={1} max={365} aria-label="Days to keep registrants" value={d.retentionDays} onChange={(e) => set({ retentionDays: e.target.value })} className={`${INPUT} max-w-[180px]`} />
        </Row>
      </div>
      <div className="flex items-center gap-3">
        <button type="button" disabled={busy} onClick={() => void save()} className={BTN_PRIMARY}>{busy && <Loader2 size={16} className="animate-spin" />} Save settings</button>
        {note && <p role="status" className="text-[15px] text-[#4A4E55]">{note}</p>}
      </div>
    </div>
  );
}
