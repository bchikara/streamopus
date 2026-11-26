'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { BTN_SECONDARY, FOCUS, INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '../ui';
import type { FieldType, WebinarField } from './api';

/**
 * The host's own sign-up questions (Zoom Webinar's "custom questions",
 * Livestorm's registration fields): a short answer, one choice from a list,
 * or a checkbox; each required or optional. Name, email and consent are
 * always asked and are not listed here.
 */

const TYPES: Array<{ type: FieldType; label: string }> = [
  { type: 'text', label: 'Short answer' }, { type: 'choice', label: 'One choice' }, { type: 'checkbox', label: 'Checkbox' },
];
const MAX = 10;

function newId(fields: WebinarField[]): string {
  let n = fields.length + 1;
  while (fields.some((f) => f.id === `q${n}`)) n++;
  return `q${n}`;
}

function FieldRow({ f, onChange, onRemove }: { f: WebinarField; onChange: (f: WebinarField) => void; onRemove: () => void }) {
  const [optionsText, setOptionsText] = useState(f.options.join('\n'));
  return (
    <li className="space-y-3 p-4">
      <div className="flex items-start gap-2">
        <label className="flex-1">
          <span className="sr-only">Question</span>
          <input value={f.label} maxLength={120} placeholder="Question, for example Company" onChange={(e) => onChange({ ...f, label: e.target.value })} className={INPUT} />
        </label>
        <button type="button" onClick={onRemove} aria-label={`Remove ${f.label || 'question'}`} className={`grid h-11 w-11 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] ${FOCUS}`}><Trash2 size={15} /></button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="Answer type" className={SEGMENTED}>
          {TYPES.map((t) => <button key={t.type} type="button" role="radio" aria-checked={f.type === t.type} onClick={() => onChange({ ...f, type: t.type })} className={SEGMENT}>{t.label}</button>)}
        </div>
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={f.required} onChange={(e) => onChange({ ...f, required: e.target.checked })} className="h-4 w-4 accent-black" /> Required</label>
      </div>
      {f.type === 'choice' && (
        <label className="block">
          <span className="mb-1 block text-[13px] text-[#4A4E55]">Choices, one per line (at least two)</span>
          <textarea rows={3} value={optionsText} onChange={(e) => { setOptionsText(e.target.value); onChange({ ...f, options: e.target.value.split('\n').map((o) => o.trim()).filter(Boolean) }); }} className={INPUT} />
        </label>
      )}
    </li>
  );
}

export function FieldsEditor({ fields, onChange }: { fields: WebinarField[]; onChange: (f: WebinarField[]) => void }) {
  return (
    <div className="space-y-3">
      {fields.length > 0 && (
        <ul className={LIST_CARD}>
          {fields.map((f, i) => (
            <FieldRow key={f.id} f={f} onChange={(next) => onChange(fields.map((x, j) => (j === i ? next : x)))} onRemove={() => onChange(fields.filter((_, j) => j !== i))} />
          ))}
        </ul>
      )}
      <button type="button" disabled={fields.length >= MAX} onClick={() => onChange([...fields, { id: newId(fields), label: '', type: 'text', required: false, options: [] }])} className={BTN_SECONDARY}>
        <Plus size={15} /> Add a question
      </button>
    </div>
  );
}
