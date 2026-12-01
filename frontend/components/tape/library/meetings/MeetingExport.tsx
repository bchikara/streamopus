'use client';

import { useEffect, useRef, useState } from 'react';
import { CalendarCheck, CalendarDays, ChevronDown, ClipboardList, Download, FileSpreadsheet } from 'lucide-react';
import { api } from '@/lib/api';
import {
  checklistMarkdown, emptyExportLine, exportPath, TASK_TOOL_NOTE, TASK_TOOLS, type ExportChoice, type RemindableItem,
} from '@/lib/meeting/followUp';
import { BTN_SECONDARY, CHIP, MENU, MENU_ITEM } from '../../ui';
import { download } from '../transcriptText';

/**
 * Action items taken somewhere else (Linear's "Copy as" and Notion's export
 * menu: one button, a short menu of formats, each says what it is for).
 * Calendar to-dos for Apple Reminders and Outlook, all-day holds for Google
 * Calendar (it ignores to-dos), a CSV for spreadsheets and task-tool imports,
 * and a Markdown checklist to paste. Linear, Asana, Notion and Jira are
 * listed greyed with "Not available yet" (Linear's own integrations page
 * shows unconnected tools the same way) instead of pretending to sync.
 */

interface ExportReply { fileName?: string; mimeType?: string; content?: string; count?: number; message?: string }

function useMenu() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return { open, setOpen, box };
}

const FILES: Array<{ c: ExportChoice; label: string; hint: string; Icon: typeof CalendarCheck }> = [
  { c: 'ics-todo', label: 'Calendar to-dos (.ics)', hint: 'Apple Reminders, Outlook tasks', Icon: CalendarCheck },
  { c: 'ics-hold', label: 'Calendar holds (.ics)', hint: 'Google Calendar: an all-day entry on each due day', Icon: CalendarDays },
  { c: 'csv', label: 'Spreadsheet (.csv)', hint: 'Sheets, Excel, or a task tool’s import', Icon: FileSpreadsheet },
];

export function MeetingExport({ meetingId, title, items }: { meetingId: string; title: string; items: RemindableItem[] }) {
  const { open, setOpen, box } = useMenu();
  const [line, setLine] = useState('');
  const pickFile = async (c: ExportChoice) => {
    setLine('');
    const r = await api.get<unknown>(exportPath(meetingId, c));
    const b = r as unknown as ExportReply;
    if (!r.success || typeof b.content !== 'string' || !b.fileName) { setLine(b.message || 'That did not go through. Try again.'); return; }
    if (!b.count) { setLine(emptyExportLine(c)); return; }
    download(b.fileName, b.content, b.mimeType ?? 'text/plain');
    setOpen(false);
  };
  const copyChecklist = async () => {
    try { await navigator.clipboard.writeText(checklistMarkdown(title, items)); setLine('Checklist copied. Paste it into a doc or an issue.'); } catch { setLine('Could not copy. Your browser blocked the clipboard.'); }
  };
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => { setOpen((v) => !v); setLine(''); }} aria-expanded={open} aria-haspopup="menu" className={BTN_SECONDARY} data-testid="meeting-actions-export">
        <Download size={15} aria-hidden /> Export items <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label="Export action items" className={`${MENU} absolute right-0 z-30 mt-2 w-[min(340px,calc(100vw-32px))]`}>
          {FILES.map(({ c, label, hint, Icon }) => (
            <button key={c} type="button" role="menuitem" onClick={() => void pickFile(c)} className={MENU_ITEM} data-testid={`meeting-export-${c}`}>
              <Icon size={16} aria-hidden className="shrink-0" />
              <span className="min-w-0"><span className="block font-medium">{label}</span><span className="block text-[12px] text-[#4A4E55]">{hint}</span></span>
            </button>
          ))}
          <button type="button" role="menuitem" onClick={() => void copyChecklist()} className={MENU_ITEM} data-testid="meeting-export-checklist">
            <ClipboardList size={16} aria-hidden className="shrink-0" />
            <span className="min-w-0"><span className="block font-medium">Copy checklist (Markdown)</span><span className="block text-[12px] text-[#4A4E55]">Notion, GitHub, Obsidian paste it as to-dos</span></span>
          </button>
          <p className="mx-3 mb-1 mt-2 border-t border-[#E3E5E8] pt-2 text-[12px] font-semibold text-[#4A4E55]">Send to a task tool</p>
          {TASK_TOOLS.map((tool) => (
            <div key={tool} role="menuitem" aria-disabled="true" className="flex items-center justify-between gap-2 px-3 py-1.5 text-[14px] text-[#6B6F76]" data-testid="meeting-export-tool">
              <span>{tool}</span><span className={CHIP}>{TASK_TOOL_NOTE}</span>
            </div>
          ))}
          {line && <p role="status" className="mx-3 mb-1 mt-2 text-[13px] text-[#4A4E55]">{line}</p>}
        </div>
      )}
      {!open && line && <p role="status" className="absolute right-0 mt-1 w-[260px] text-right text-[13px] text-[#4A4E55]">{line}</p>}
    </div>
  );
}
