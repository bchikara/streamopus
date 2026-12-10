'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Lock, Plus, Trash2 } from 'lucide-react';
import { BTN_SECONDARY, ICON_BTN_SM, INPUT, LIST_CARD } from '../ui';
import type { FieldType, WebinarField } from './api';

/**
 * The host's own sign-up questions (HubSpot forms, Typeform, Zoom Webinar's
 * custom questions, Livestorm's registration fields). Email is always first
 * and locked, then name (HubSpot: email is the contact's key, so it is never
 * optional or moved). Each question has a type, a required switch and Up/Down
 * buttons to reorder (buttons, not only dragging, so it works by keyboard).
 * The server checks everything again (backend utils/webinarFields.ts).
 */

export const FIELD_TYPE_LABEL: Record<FieldType, string> = {
  text: 'Short text', long: 'Long text', choice: 'Dropdown', multi: 'Checkboxes', checkbox: 'Yes/no box', consent: 'Consent box', phone: 'Phone',
};
const TYPES = Object.keys(FIELD_TYPE_LABEL) as FieldType[];
export const MAX_FIELDS = 15;

function newId(fields: WebinarField[]): string {
  let n = fields.length + 1;
  while (fields.some((f) => f.id === `q${n}`)) n++;
  return `q${n}`;
}

const hasOptions = (t: FieldType) => t === 'choice' || t === 'multi';

function FieldRow({ f, index, count, onChange, onRemove, onMove }: { f: WebinarField; index: number; count: number; onChange: (f: WebinarField) => void; onRemove: () => void; onMove: (by: -1 | 1) => void }) {
  const [optionsText, setOptionsText] = useState(f.options.join('\n'));
  const name = f.label || 'question';
  return (
    <li className="space-y-3 p-4">
      <div className="flex items-start gap-2">
        <label className="flex-1">
          <span className="sr-only">{f.type === 'consent' ? 'Consent words' : 'Question'}</span>
          {f.type === 'consent'
            ? <textarea rows={2} value={f.label} maxLength={400} placeholder="For example: Send me news and offers from Acme. I can unsubscribe at any time." onChange={(e) => onChange({ ...f, label: e.target.value })} className={INPUT} />
            : <input value={f.label} maxLength={120} placeholder="Question, for example Company" onChange={(e) => onChange({ ...f, label: e.target.value })} className={INPUT} />}
        </label>
        <button type="button" disabled={index === 0} onClick={() => onMove(-1)} aria-label={`Move ${name} up`} className={ICON_BTN_SM}><ArrowUp size={15} /></button>
        <button type="button" disabled={index === count - 1} onClick={() => onMove(1)} aria-label={`Move ${name} down`} className={ICON_BTN_SM}><ArrowDown size={15} /></button>
        <button type="button" onClick={onRemove} aria-label={`Remove ${name}`} className={ICON_BTN_SM}><Trash2 size={15} /></button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-[14px]">
          <span className="text-[#4A4E55]">Type</span>
          <select value={f.type} onChange={(e) => onChange({ ...f, type: e.target.value as FieldType })} className={`${INPUT} !w-auto !py-1.5`}>
            {TYPES.map((t) => <option key={t} value={t}>{FIELD_TYPE_LABEL[t]}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={f.required} onChange={(e) => onChange({ ...f, required: e.target.checked })} className="h-4 w-4 accent-black" /> Required</label>
      </div>
      {hasOptions(f.type) && (
        <label className="block">
          <span className="mb-1 block text-[13px] text-[#4A4E55]">{f.type === 'choice' ? 'Choices, one per line (at least two)' : 'Boxes, one per line'}</span>
          <textarea rows={3} value={optionsText} onChange={(e) => { setOptionsText(e.target.value); onChange({ ...f, options: e.target.value.split('\n').map((o) => o.trim()).filter(Boolean) }); }} className={INPUT} />
        </label>
      )}
    </li>
  );
}

function Fixed({ label }: { label: string }) {
  return (
    <li className="flex items-center gap-2 p-4 text-[15px]">
      <Lock size={14} aria-hidden className="text-[#4A4E55]" /> <span className="font-medium">{label}</span> <span className="text-[14px] text-[#4A4E55]">Always asked</span>
    </li>
  );
}

export function FieldsEditor({ fields, onChange }: { fields: WebinarField[]; onChange: (f: WebinarField[]) => void }) {
  const move = (i: number, by: -1 | 1) => {
    const j = i + by;
    if (j < 0 || j >= fields.length) return;
    const next = [...fields];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  return (
    <div className="space-y-3">
      <ul className={LIST_CARD} aria-label="Registration questions">
        <Fixed label="Email" />
        <Fixed label="Your name" />
        {fields.map((f, i) => (
          <FieldRow key={f.id} f={f} index={i} count={fields.length} onMove={(by) => move(i, by)}
            onChange={(next) => onChange(fields.map((x, j) => (j === i ? next : x)))} onRemove={() => onChange(fields.filter((_, j) => j !== i))} />
        ))}
      </ul>
      <button type="button" disabled={fields.length >= MAX_FIELDS} onClick={() => onChange([...fields, { id: newId(fields), label: '', type: 'text', required: false, options: [] }])} className={BTN_SECONDARY}>
        <Plus size={15} /> Add a question
      </button>
      {fields.length >= MAX_FIELDS && <p className="text-[14px] text-[#4A4E55]">Up to {MAX_FIELDS} questions.</p>}
    </div>
  );
}
