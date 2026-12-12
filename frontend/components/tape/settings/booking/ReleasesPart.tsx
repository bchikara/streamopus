'use client';

import { useState } from 'react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, INPUT, LIST_CARD } from '../../ui';
import { archiveRelease, createRelease, saveRelease, type ReleaseForm } from '@/lib/booking/api';

/**
 * The host's guest releases: start from Cue's draft (clearly marked as a
 * draft to replace) or paste your own. Saving changed text adds a version;
 * guests who signed keep the version they signed, and the guest list says
 * when someone signed an earlier one.
 */

function Editor({ form, onSaved }: { form: ReleaseForm; onSaved: (f: ReleaseForm) => void }) {
  const [name, setName] = useState(form.name);
  const [text, setText] = useState(form.text);
  const [note, setNote] = useState('');
  const changed = text !== form.text || name !== form.name;
  const save = async () => {
    const r = await saveRelease(form.id, { name, text });
    if (r.ok) { onSaved(r.value); setNote(r.value.version > form.version ? `Saved as version ${r.value.version}. Guests sign this version from now on.` : 'Saved'); } else setNote(r.message);
  };
  return (
    <div className="space-y-2 p-5">
      <input aria-label="Release name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className={INPUT} />
      <textarea aria-label="Release text" rows={10} value={text} maxLength={6000} onChange={(e) => setText(e.target.value)} className={`${INPUT} font-mono text-[13px]`} data-testid="release-text" />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-[#4A4E55]">Version {form.version} · {text.length}/6000</span>
        {note && <span role="status" className="text-[13px] text-[#4A4E55]">{note}</span>}
        <span className="ml-auto flex gap-2">
          <button type="button" className={BTN_SECONDARY} onClick={() => void archiveRelease(form.id).then((r) => (r.ok ? onSaved({ ...form, archived: true }) : setNote(r.message)))}>Archive</button>
          <button type="button" disabled={!changed} onClick={() => void save()} className={BTN_PRIMARY_SM}>Save</button>
        </span>
      </div>
    </div>
  );
}

export function ReleasesPart({ releases, onChange, showName }: { releases: ReleaseForm[]; onChange: (r: ReleaseForm[]) => void; showName: string }) {
  const [note, setNote] = useState('');
  const add = async (fromTemplate: boolean) => {
    const r = await createRelease(fromTemplate ? { fromTemplate: true, show: showName } : { name: 'My guest release', text: 'Write your release here. It needs at least forty characters to be saved as a release.' });
    if (r.ok) onChange([...releases, r.value]); else setNote(r.message);
  };
  const live = releases.filter((r) => !r.archived);
  return (
    <div className="space-y-3">
      <p className="text-[14px] text-[#4A4E55]">The draft template is not legal advice. Change it to your own words, or have a lawyer check it, before guests sign it.</p>
      {live.map((f) => (
        <div key={f.id} className={LIST_CARD}>
          <Editor form={f} onSaved={(next) => onChange(next.archived ? releases.filter((x) => x.id !== f.id) : releases.map((x) => (x.id === f.id ? next : x)))} />
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void add(true)} className={BTN_SECONDARY} data-testid="release-from-template">Start from the draft template</button>
        <button type="button" onClick={() => void add(false)} className={BTN_SECONDARY}>Write my own</button>
      </div>
      {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
    </div>
  );
}
