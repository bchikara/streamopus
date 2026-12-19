'use client';

import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY, BTN_SECONDARY, CHECKBOX, INPUT } from '../ui';
import { makeAvatar } from '@/lib/avatars/avatarApi';
import type { AvatarItem } from '@/lib/avatars/avatarView';
import type { LibraryItem } from '../library/data';

/**
 * Make my avatar: consent first, one time. HeyGen and Synthesia both put a
 * consent step in front of a personal avatar (HeyGen: the subject reads a
 * statement on camera; Synthesia: recorded consent at creation; Tavus: a
 * spoken statement at the start of the training clip), and none lets you
 * skip it. Same pattern here, in one dialog: read the statement, say the
 * line on camera when you record, pick that take, sign with your name. The
 * button stays off until all three are done. Nothing is sent before it.
 */

interface Props {
  open: boolean;
  onClose: () => void;
  consent: { version: string; text: string };
  provider: string;
  takes: LibraryItem[];
  onMade: (a: AvatarItem) => void;
}

/** The line Tavus checks for at the start of the clip (backend utils/avatarRules.ts spokenConsentLine). */
const spokenLine = (name: string, provider: string) => `"I, ${name.trim() || '[your full name]'}, am currently speaking and consent ${provider} to create an AI clone of me by using the audio and video samples I provide. I understand that this AI clone can be used to create videos that look and sound like me."`;

export function MakeAvatarDialog({ open, onClose, consent, provider, takes, onMade }: Props) {
  const [name, setName] = useState('My avatar');
  const [signed, setSigned] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [take, setTake] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const choices = useMemo(() => takes.flatMap((i) => i.takes.filter((t) => !t.audioOnly && t.duration > 0).map((t) => ({ id: t.id, label: `${i.showName}: ${t.name || i.name}` }))), [takes]);
  const ready = agreed && signed.trim().length >= 2 && Boolean(take) && !busy;

  async function submit() {
    setBusy(true);
    setError('');
    const r = await makeAvatar({ name, recordingId: take, consent: { agreed: true, version: consent.version, signedName: signed.trim() } });
    setBusy(false);
    if (!r.ok) { setError(r.message); return; }
    onMade(r.value);
    onClose();
  }

  const footer = (
    <div className="flex justify-end gap-2">
      <button type="button" onClick={onClose} className={BTN_SECONDARY}>Cancel</button>
      <button type="button" onClick={submit} disabled={!ready} data-testid="avatar-make-submit" className={BTN_PRIMARY}>
        {busy && <Loader2 size={16} className="animate-spin" aria-hidden />} Make my avatar
      </button>
    </div>
  );

  return (
    <Modal open={open} onClose={onClose} title="Make an avatar of you" description={`Only of yourself. ${provider} builds it from a short clip of you.`} maxWidth="max-w-xl" footer={footer}>
      <div className="space-y-4 text-[15px]">
        <ol className="list-decimal space-y-1.5 pl-5 text-[14px] text-[#4A4E55]">
          <li>Record yourself for 1 to 2 minutes in a solo session, facing the camera, in good light.</li>
          <li>Start the clip by saying this line out loud: <span className="text-black">{spokenLine(signed, provider)}</span></li>
          <li>Pick that take below and sign.</li>
        </ol>
        <label className="block">
          <span className="block text-[14px] font-medium">The take of you</span>
          <select value={take} onChange={(e) => setTake(e.target.value)} className={`mt-1 ${INPUT}`} data-testid="avatar-take">
            <option value="">Pick a take</option>
            {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="block text-[14px] font-medium">Avatar name</span>
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={`mt-1 ${INPUT}`} />
        </label>
        <div className="rounded-[14px] bg-[#F6F7F8] p-3 text-[14px] leading-relaxed" data-testid="avatar-consent-text">{consent.text}</div>
        <label className="flex items-start gap-2.5 text-[14px]">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className={`${CHECKBOX} mt-0.5`} data-testid="avatar-consent-agree" />
          <span>I am the person in this clip and I agree to the statement above.</span>
        </label>
        <label className="block">
          <span className="block text-[14px] font-medium">Type your full name to sign</span>
          <input value={signed} maxLength={120} onChange={(e) => setSigned(e.target.value)} autoComplete="name" className={`mt-1 ${INPUT}`} data-testid="avatar-consent-name" />
        </label>
        {error && <p role="alert" className="text-[14px] text-[#B42318]">{error}</p>}
      </div>
    </Modal>
  );
}
