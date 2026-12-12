'use client';

import { Plus, X } from 'lucide-react';
import { ICON_BTN_SM, INPUT } from '../../ui';
import { Switch } from '../parts';
import { DAYS } from '@/lib/booking/slots';
import type { Question, WeeklyWindow } from '@/lib/booking/api';

/**
 * Weekly hours (Calendly's availability: one row per weekday, a switch, then
 * from-to blocks; a second block for a split day) and the host's questions
 * (Calendly's invitee questions: text, paragraph or one choice).
 */

const TIMES = Array.from({ length: 97 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);

export function HoursEditor({ windows, onChange }: { windows: WeeklyWindow[]; onChange: (w: WeeklyWindow[]) => void }) {
  const ofDay = (d: number) => windows.filter((w) => w.day === d);
  const replace = (d: number, next: WeeklyWindow[]) => onChange([...windows.filter((w) => w.day !== d), ...next].sort((a, b) => a.day - b.day || a.from.localeCompare(b.from)));
  return (
    <div className="divide-y divide-[#E3E5E8]" data-testid="hours-editor">
      {[1, 2, 3, 4, 5, 6, 0].map((d) => {
        const blocks = ofDay(d);
        return (
          <div key={d} className="flex flex-wrap items-center gap-3 py-2.5">
            <Switch label={`Available on ${DAYS[d]}`} on={blocks.length > 0} onChange={(on) => replace(d, on ? [{ day: d, from: '09:00', to: '17:00' }] : [])} />
            <span className="w-[96px] text-[15px] font-medium">{DAYS[d]}</span>
            {!blocks.length && <span className="text-[14px] text-[#6B6F76]">Unavailable</span>}
            <div className="flex flex-wrap gap-2">
              {blocks.map((b, i) => (
                <span key={i} className="flex items-center gap-1">
                  <select aria-label={`${DAYS[d]} from`} value={b.from} onChange={(e) => replace(d, blocks.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} className={`${INPUT} w-auto py-1.5`}>
                    {TIMES.slice(0, 96).map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                  <span aria-hidden>–</span>
                  <select aria-label={`${DAYS[d]} until`} value={b.to} onChange={(e) => replace(d, blocks.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} className={`${INPUT} w-auto py-1.5`}>
                    {TIMES.slice(1).map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                  {blocks.length > 1 && <button type="button" aria-label={`Remove ${DAYS[d]} block`} onClick={() => replace(d, blocks.filter((_, j) => j !== i))} className={ICON_BTN_SM}><X size={14} /></button>}
                </span>
              ))}
            </div>
            {blocks.length > 0 && blocks.length < 3 && (
              <button type="button" aria-label={`Add hours on ${DAYS[d]}`} onClick={() => replace(d, [...blocks, { day: d, from: '18:00', to: '20:00' }])} className={ICON_BTN_SM}><Plus size={14} /></button>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function QuestionsEditor({ questions, onChange }: { questions: Question[]; onChange: (q: Question[]) => void }) {
  const set = (i: number, patch: Partial<Question>) => onChange(questions.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  return (
    <div className="space-y-3" data-testid="questions-editor">
      {questions.map((q, i) => (
        <div key={q.id || i} className="space-y-2 rounded-[16px] bg-[#F6F7F8] p-3">
          <div className="flex flex-wrap items-center gap-2">
            <input aria-label={`Question ${i + 1}`} value={q.label} maxLength={120} onChange={(e) => set(i, { label: e.target.value })} className={`${INPUT} min-w-[200px] flex-1`} placeholder="What should we know?" />
            <select aria-label={`Question ${i + 1} type`} value={q.kind} onChange={(e) => set(i, { kind: e.target.value as Question['kind'], options: e.target.value === 'choice' ? (q.options?.length ? q.options : ['', '']) : undefined })} className={`${INPUT} w-auto`}>
              <option value="text">Short answer</option><option value="long">Paragraph</option><option value="choice">One choice</option>
            </select>
            <label className="flex items-center gap-1.5 text-[14px]"><input type="checkbox" checked={q.required} onChange={(e) => set(i, { required: e.target.checked })} className="h-4 w-4 accent-black" /> Required</label>
            <button type="button" aria-label={`Remove question ${i + 1}`} onClick={() => onChange(questions.filter((_, j) => j !== i))} className={ICON_BTN_SM}><X size={14} /></button>
          </div>
          {q.kind === 'choice' && (
            <input aria-label={`Question ${i + 1} choices`} value={(q.options ?? []).join(', ')} onChange={(e) => set(i, { options: e.target.value.split(',').map((s) => s.trimStart()) })} className={INPUT} placeholder="Choices, separated by commas" />
          )}
        </div>
      ))}
      {questions.length < 8 && (
        <button type="button" onClick={() => onChange([...questions, { id: '', label: '', kind: 'text', required: false }])} className="inline-flex items-center gap-1.5 text-[14px] font-medium underline underline-offset-2">
          <Plus size={14} aria-hidden /> Add a question
        </button>
      )}
    </div>
  );
}
