'use client';

import { Check, Pause, Play, RotateCw, X } from 'lucide-react';
import type { UploadJob } from '@/lib/upload/uploadQueue';
import { sizeText } from '@/lib/upload/addFiles';
import { speedText, timeLeftText } from '@/lib/upload/scheduler';
import { FOCUS } from '../ui';

/** One file in the upload tray: name, show, a bar, speed and time left, and its pause / resume / cancel. */

const ICON_BTN = `grid h-7 w-7 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`;

function statusLine(j: UploadJob): string {
  const pct = j.size ? Math.floor((j.loaded / j.size) * 100) : 0;
  switch (j.state) {
    case 'queued': return 'Waiting';
    case 'paused': return `Paused at ${pct}%`;
    case 'stopped': return j.error ?? 'Upload stopped';
    case 'done': return 'Added';
    case 'failed': return j.error ?? 'Upload failed';
    case 'cancelled': return 'Cancelled';
    default: {
      if (j.reconnecting) return `Reconnecting... ${pct}%`;
      const bits = [`${sizeText(j.loaded)} of ${sizeText(j.size)}`, speedText(j.speed), timeLeftText(j.secondsLeft)].filter(Boolean);
      return bits.join(' · ');
    }
  }
}

export function UploadRow({ job, onPause, onResume, onCancel }: { job: UploadJob; onPause: () => void; onResume: () => void; onCancel: () => void }) {
  const pct = job.size ? Math.min(100, (job.loaded / job.size) * 100) : 0;
  const going = job.state === 'uploading' || job.state === 'queued';
  const problem = job.state === 'failed' || job.state === 'stopped';
  return (
    <li className="px-4 py-3" data-testid="upload-row" data-state={job.state}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-medium" title={job.name}>{job.name}</p>
          <p className={`truncate text-[12px] tabular-nums ${job.state === 'failed' ? 'text-[#C42A14]' : 'text-[#6B6F76]'}`} role={job.state === 'failed' ? 'alert' : undefined}>
            {statusLine(job)}{job.projectName && job.state !== 'failed' ? ` · ${job.projectName}` : ''}
          </p>
        </div>
        {job.state === 'done' && <Check size={16} aria-label="Added" />}
        {going && !job.small && <button type="button" onClick={onPause} aria-label={`Pause ${job.name}`} className={ICON_BTN}><Pause size={14} /></button>}
        {(job.state === 'paused' || (problem && !job.small)) && (
          <button type="button" onClick={onResume} aria-label={`${problem ? 'Retry' : 'Resume'} ${job.name}`} className={ICON_BTN}>{problem ? <RotateCw size={14} /> : <Play size={14} />}</button>
        )}
        {(going || job.state === 'paused' || job.state === 'stopped') && !(job.small && job.state === 'uploading') && (
          <button type="button" onClick={onCancel} aria-label={`Cancel ${job.name}`} className={ICON_BTN}><X size={14} /></button>
        )}
      </div>
      {job.state !== 'done' && job.state !== 'cancelled' && job.state !== 'failed' && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#E3E5E8]" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={`${job.name} upload`}>
          <div className={`h-full rounded-full transition-[width] ${job.state === 'uploading' ? 'bg-black' : 'bg-[#9AA0A8]'}`} style={{ width: `${pct}%` }} />
        </div>
      )}
    </li>
  );
}
