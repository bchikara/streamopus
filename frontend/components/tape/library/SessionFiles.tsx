import { Download } from 'lucide-react';
import { SafetyNote } from './SafetyNote';
import { length, trackUrl, type SessionTake } from './data';

/**
 * Every file the session produced, per take and per person: the hand-off an
 * editor needs (research need 1: "a producer cannot edit a file they cannot
 * find"). Each track says whether it is safe, then offers the download.
 */

const SOURCE: Record<string, string> = { camera: 'Camera', mic: 'Microphone', audio: 'Microphone', screen: 'Screen', 'system-audio': 'Screen audio', video: 'Video' };
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

function size(bytes: number): string {
  if (!bytes) return '';
  return bytes > 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

export function SessionFiles({ takes }: { takes: SessionTake[] }) {
  return (
    <div className="space-y-8">
      {takes.map((take, n) => (
        <section key={take.id} aria-label={`Take ${n + 1} files`}>
          <h3 className="mb-2 flex items-baseline gap-3 text-[17px] font-medium">
            Take {n + 1}
            <span className="text-[14px] font-normal text-[#6B6F76]">{new Date(take.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · {length(take.duration)}</span>
          </h3>
          {take.tracks.length === 0 ? <p className="text-[15px] text-[#6B6F76]">No tracks in this take.</p> : (
            <ul className="divide-y divide-[#E3E5E8] rounded-[16px] border border-[#E3E5E8]">
              {take.tracks.map((t) => (
                <li key={t.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_120px_90px_170px_auto]">
                  <span className="min-w-0"><span className="block truncate font-medium">{t.person}</span><span className="text-[14px] text-[#6B6F76]">{SOURCE[t.source] ?? t.source}</span></span>
                  <span className="hidden text-[14px] tabular-nums text-[#4A4E55] sm:block">{t.duration ? length(t.duration) : ''}</span>
                  <span className="hidden text-[14px] tabular-nums text-[#4A4E55] sm:block">{size(t.size)}</span>
                  <span className="hidden text-[14px] sm:block"><SafetyNote tracks={1} ready={t.status === 'ready' ? 1 : 0} failed={t.status === 'error' || t.status === 'failed' ? 1 : 0} /></span>
                  {t.status === 'ready'
                    ? <a href={trackUrl(t.id)} download className={`flex items-center gap-1.5 rounded-full border-[1.5px] border-black px-3 py-1.5 text-[14px] font-medium hover:bg-black hover:text-white ${FOCUS}`}><Download size={14} aria-hidden /> Download</a>
                    : <span className="text-[14px] text-[#9AA0A8]">Not ready</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
