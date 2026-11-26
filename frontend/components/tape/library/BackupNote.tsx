import { LifeBuoy } from 'lucide-react';
import type { BackupUsed } from './data';

/**
 * Says, in plain words, when a take used the server's backup copy for someone
 * because their own recording did not fully arrive (backend services/backupCopy/).
 * Riverside marks a track recovered from its cloud copy the same way: on the
 * take, quietly, not as an error, because the take is whole. One calm grey line
 * per person; the stretch is named when only part of the take was filled.
 */

function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function backupLine(u: BackupUsed): string {
  if (u.whole) return `Used the backup copy for ${u.person}. Their own recording never arrived, so their part is lower quality.`;
  const parts = u.stretches.slice(0, 3).map((s) => `${clock(s.fromSec)} to ${clock(s.toSec)}`);
  const more = u.stretches.length > 3 ? ` and ${u.stretches.length - 3} more` : '';
  return `Used the backup copy for ${u.person} from ${parts.join(', ')}${more}, where their own recording was missing.`;
}

export function BackupNote({ used }: { used?: BackupUsed[] }) {
  if (!used?.length) return null;
  return (
    <ul className="mt-1 space-y-1" aria-label="Backup copy">
      {used.map((u) => (
        <li key={u.person} className="flex items-start gap-1.5 text-[13px] text-[#4A4E55]">
          <LifeBuoy size={14} className="mt-0.5 shrink-0" aria-hidden /> {backupLine(u)}
        </li>
      ))}
    </ul>
  );
}
