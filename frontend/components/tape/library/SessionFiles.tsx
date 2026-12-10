import { Download } from 'lucide-react';
import { BTN_SECONDARY, LIST_CARD } from '../ui';
import { SafetyNote } from './SafetyNote';
import { BackupNote } from './BackupNote';
import { downloadUrl, length, type FileTrack, type SessionTake } from './data';

/**
 * Every file the session produced, per take and per person: the hand-off an
 * editor needs (research need 1: "a producer cannot edit a file they cannot
 * find"). Each track says whether it is safe, then offers the download.
 */

const SOURCE: Record<string, string> = { camera: 'Camera', mic: 'Microphone', audio: 'Microphone', screen: 'Screen', 'system-audio': 'Screen audio', music: 'Music played in the show', video: 'Video' };

/** The file type in an editor's words, so nobody opens a download to find out what it is. */
const FORMAT: Record<string, string> = {
  'audio/wav': 'WAV, lossless', 'audio/webm': 'Opus (WebM)', 'audio/mp4': 'AAC (M4A)', 'audio/mpeg': 'MP3',
  'video/mp4': 'MP4', 'video/webm': 'WebM',
};

function kind(t: FileTrack): string {
  const source = SOURCE[t.source] ?? t.source;
  const format = FORMAT[t.format];
  return format ? `${source} · ${format}` : source;
}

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
            <span className="text-[14px] font-normal text-[#6B6F76]">{new Date(take.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · {length(take.duration)}{take.audioOnly ? ' · Audio only' : ''}</span>
          </h3>
          <BackupNote used={take.backupUsed} />
          {take.tracks.length === 0 ? <p className="text-[15px] text-[#6B6F76]">No tracks in this take.</p> : (
            <ul className={LIST_CARD}>
              {take.tracks.map((t) => (
                <li key={t.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_120px_90px_170px_auto]">
                  <span className="min-w-0"><span className="block truncate font-medium">{t.person}</span><span className="text-[14px] text-[#6B6F76]">{kind(t)}</span></span>
                  <span className="hidden text-[14px] tabular-nums text-[#4A4E55] sm:block">{t.duration ? length(t.duration) : ''}</span>
                  <span className="hidden text-[14px] tabular-nums text-[#4A4E55] sm:block">{size(t.size)}</span>
                  <span className="hidden text-[14px] sm:block"><SafetyNote tracks={1} ready={t.status === 'ready' ? 1 : 0} failed={t.status === 'error' || t.status === 'failed' ? 1 : 0} /></span>
                  {t.status === 'ready'
                    ? <a href={downloadUrl(t.id, `${t.person} - Take ${n + 1} - ${SOURCE[t.source] ?? t.source}`)} download className={BTN_SECONDARY}><Download size={14} aria-hidden /> Download</a>
                    : <span className="text-[14px] text-[#6B6F76]">Not ready</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
