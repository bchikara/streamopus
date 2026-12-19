/**
 * Words and numbers for the recap after a show (backend GET
 * /api/sessions/:id/recap). Riverside's post-recording screen and Loom's
 * after-recording page lead with whether the recording is safe, then what is
 * being made from it; these turn the server's states into that: one line per
 * person, one line for the clips, the show's length. Pure, so the check pins
 * it.
 */

export type UploadState = 'uploading' | 'finishing' | 'saved' | 'failed' | 'waiting' | 'not-recorded';
export type ClipState = 'waiting-upload' | 'transcribing' | 'finding' | 'ready' | 'none-found' | 'not-started' | 'failed';

export interface PersonUpload { state: UploadState; percent: number | null; secondsLeft: number | null; offline: boolean }
export interface RecapPerson { id: string; name: string; role: 'host' | 'producer' | 'guest'; recorded: boolean; upload: PersonUpload | null }
export interface RecapClips { state: ClipState; count: number; progress: number | null }

export interface Recap {
  session: { id: string; name: string; kind: 'show' | 'meeting'; status: string; projectId: string | null; startedAt: string | null; endedAt: string | null; lengthSec: number };
  people: RecapPerson[];
  takes: Array<{ id: string; name: string; durationSec: number; status: string }>;
  clips: RecapClips & { takes: Array<RecapClips & { id: string; name: string }> };
  stream: { peak: number | null; chat: number; destinations: string[]; liveSec: number } | null;
  series: { seriesId: string; label: string | null; next: { id: string; name: string; start: number } | null } | null;
  settled: boolean;
}

/** "1 h 4 min", "12 min", "45 s". */
export function lengthText(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

function leftText(sec: number | null): string {
  if (sec === null || sec <= 0) return '';
  if (sec < 60) return ', under a minute left';
  return `, about ${Math.round(sec / 60)} min left`;
}

/** The short line next to a person's name. */
export function uploadLine(u: PersonUpload | null): string {
  if (!u) return 'Not recorded';
  switch (u.state) {
    case 'uploading': return u.offline ? 'Waiting for their connection. Nothing is lost.' : `Uploading${u.percent !== null ? ` ${u.percent}%` : ''}${leftText(u.secondsLeft)}`;
    case 'finishing': return 'Uploaded. Putting it together.';
    case 'saved': return 'Saved';
    case 'failed': return 'Upload failed';
    case 'waiting': return 'Waiting for their upload';
    default: return 'Not recorded';
  }
}

/** Upload states that still move, so the page keeps asking. */
export const isMoving = (u: PersonUpload | null): boolean => Boolean(u && (u.state === 'uploading' || u.state === 'finishing' || u.state === 'waiting'));

/** The headline over the people: safe, still going, or something failed. */
export function safetyLine(people: RecapPerson[]): { tone: 'safe' | 'busy' | 'failed' | 'none'; text: string } {
  const recorded = people.filter((p) => p.recorded && p.upload);
  if (!recorded.length) return { tone: 'none', text: 'Nothing was recorded in this session.' };
  const failed = recorded.filter((p) => p.upload?.state === 'failed');
  if (failed.length) return { tone: 'failed', text: `${failed.map((p) => p.name).join(', ')}: the upload failed. What arrived is saved.` };
  const busy = recorded.filter((p) => isMoving(p.upload));
  if (busy.length && busy.every((p) => p.upload?.state === 'finishing')) return { tone: 'busy', text: 'Everything is uploaded. Putting the recordings together.' };
  if (busy.length) return { tone: 'busy', text: busy.length === 1 ? `Still uploading from ${busy[0].name}. Their recording keeps going up while their tab is open.` : `Still uploading from ${busy.length} people. Their recordings keep going up while their tabs are open.` };
  return { tone: 'safe', text: 'Every recording is safe.' };
}

/** The four steps on the way to clips and which one is current. */
export const CLIP_STEPS = ['Uploads', 'Transcript', 'Finding clips', 'Clips ready'] as const;

export function clipStep(state: ClipState): number {
  switch (state) {
    case 'waiting-upload': return 0;
    case 'transcribing': case 'not-started': return 1;
    case 'finding': return 2;
    default: return 3;
  }
}

export function clipsLine(c: RecapClips): string {
  switch (c.state) {
    case 'waiting-upload': return 'Clips start once every recording is uploaded.';
    case 'transcribing': return `Writing the transcript${c.progress !== null ? ` (${c.progress}%)` : ''}. Clips come next.`;
    case 'finding': return 'Finding the best moments.';
    case 'ready': return c.count === 1 ? '1 clip is ready to review.' : `${c.count} clips are ready to review.`;
    case 'none-found': return 'No clear clips this time. You can mark moments yourself.';
    case 'failed': return 'Clips could not be made for this recording. You can try again from the session.';
    default: return 'Make clips from this recording when you are ready.';
  }
}
