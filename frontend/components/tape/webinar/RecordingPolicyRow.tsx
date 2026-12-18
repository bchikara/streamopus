import type { RecordingPolicy } from './api';
import { CHECKBOX } from '@/components/tape/ui';

/**
 * Recording rules for this show (Zoom Webinars' "only the host can record" and
 * per-panelist local recording permission; Vimeo and Kaltura's viewer
 * watermark). Three plain switches, each with what it changes for people. The
 * server enforces the first two; the watermark is said to be a deterrent, not
 * protection, so nobody relies on it as DRM.
 */

export interface PolicyDraft { rpHostOnly: boolean; rpGuestLocal: boolean; rpWatermark: boolean }

export const policyDraftOf = (p: RecordingPolicy | undefined): PolicyDraft => ({
  rpHostOnly: p?.hostOnly ?? false, rpGuestLocal: p?.guestLocal ?? true, rpWatermark: p?.watermark ?? false,
});

export const policyPatchOf = (d: PolicyDraft) => ({ recordingPolicy: { hostOnly: d.rpHostOnly, guestLocal: d.rpGuestLocal, watermark: d.rpWatermark } });

function Switch({ checked, onChange, label, hint, testId }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string; testId: string }) {
  return (
    <label className="flex items-start gap-3 text-[14px]">
      <input type="checkbox" data-testid={testId} checked={checked} onChange={(e) => onChange(e.target.checked)} className={`${CHECKBOX} mt-0.5`} />
      <span><span className="block font-medium">{label}</span><span className="block text-[#4A4E55]">{hint}</span></span>
    </label>
  );
}

export function RecordingPolicyRow({ d, onChange }: { d: PolicyDraft; onChange: (p: Partial<PolicyDraft>) => void }) {
  return (
    <div className="space-y-3 p-4 sm:p-5" data-testid="recording-policy">
      <p className="text-[15px] font-semibold">Recording</p>
      <Switch testId="policy-host-only" checked={d.rpHostOnly} onChange={(v) => onChange({ rpHostOnly: v })} label="Only I can record"
        hint="Producers cannot start, pause or stop a recording. Guests never can." />
      <Switch testId="policy-guest-local" checked={!d.rpGuestLocal} onChange={(v) => onChange({ rpGuestLocal: !v })} label="No recordings on guests' devices"
        hint="Guests' browsers keep no local copy. Their part comes from the finished-show recording and the server's backup copy, which can be lower quality." />
      <Switch testId="policy-watermark" checked={d.rpWatermark} onChange={(v) => onChange({ rpWatermark: v })} label="Show each viewer's email over the video"
        hint="A faint, moving watermark on the watch page and the replay, so a screen recording shows who made it. It discourages re-uploads; it is not copy protection." />
    </div>
  );
}
