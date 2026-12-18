/**
 * A meeting transcript as people read, search and download it (TXT and SRT,
 * the two Otter and Zoom offer for a meeting). Pure, so
 * __checks__/meeting-files.check.mjs runs it with nothing started.
 */

export interface MeetingLine {
  id: string; userId: string; name: string; startMs: number; endMs: number; text: string;
  /** Said in a breakout room (backend services/meetingLive.ts): its id and name. Unset = the main room. */
  roomId?: string; room?: string;
}
/** Lines of one speaker in a row, read as one turn (Otter, Google Meet transcripts). */
export interface Turn { userId: string; name: string; startMs: number; endMs: number; lines: MeetingLine[]; room?: string }

/** A new turn starts when the speaker changes or after this long without words. */
const TURN_GAP_MS = 20_000;

/** Adds lines that arrived live, once each, in time order. */
export function mergeLines(prev: ReadonlyArray<MeetingLine>, incoming: ReadonlyArray<MeetingLine>): MeetingLine[] {
  const seen = new Set(prev.map((l) => l.id));
  const fresh = incoming.filter((l) => !seen.has(l.id));
  if (!fresh.length) return prev as MeetingLine[];
  return [...prev, ...fresh].sort((a, b) => a.startMs - b.startMs);
}

export function groupTurns(lines: ReadonlyArray<MeetingLine>): Turn[] {
  const turns: Turn[] = [];
  for (const l of lines) {
    const last = turns[turns.length - 1];
    // A turn never spans two rooms: each turn says where it was said.
    if (last && last.userId === l.userId && last.room === l.room && l.startMs - last.endMs < TURN_GAP_MS) {
      last.lines.push(l);
      last.endMs = Math.max(last.endMs, l.endMs);
    } else {
      turns.push({ userId: l.userId, name: l.name, startMs: l.startMs, endMs: l.endMs, lines: [l], ...(l.room ? { room: l.room } : {}) });
    }
  }
  return turns;
}

/** 0:05, 12:40, 1:02:03 from the start of the meeting. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** Lines that contain every word of the query, case and accents ignored. */
export function searchLines(lines: ReadonlyArray<MeetingLine>, query: string): MeetingLine[] {
  const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return lines as MeetingLine[];
  return lines.filter((l) => { const hay = fold(`${l.name} ${l.text}`); return terms.every((t) => hay.includes(t)); });
}

/** Plain text: one paragraph per turn, "Name  0:05" above it. */
export function toTxt(title: string, lines: ReadonlyArray<MeetingLine>): string {
  const body = groupTurns(lines).map((t) => `${t.name}  ${clock(t.startMs)}${t.room ? `  (${t.room})` : ''}\n${t.lines.map((l) => l.text).join(' ')}`).join('\n\n');
  return `${title}\n\n${body}\n`;
}

const srtTime = (ms: number) => {
  const v = Math.max(0, Math.round(ms));
  const h = Math.floor(v / 3_600_000);
  const m = Math.floor((v % 3_600_000) / 60_000);
  const s = Math.floor((v % 60_000) / 1000);
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${p2(h)}:${p2(m)}:${p2(s)},${String(v % 1000).padStart(3, '0')}`;
};

/** SRT: one cue per line, the speaker's name first ("Sam: ..."), times from the start of the meeting. */
export function toSrt(lines: ReadonlyArray<MeetingLine>): string {
  return lines.map((l, i) => {
    const end = Math.max(l.endMs, l.startMs + 500);
    return `${i + 1}\n${srtTime(l.startMs)} --> ${srtTime(end)}\n${l.name}: ${l.text}\n`;
  }).join('\n');
}

/** A safe file name from the meeting's name. */
export function fileName(name: string, ext: 'txt' | 'srt'): string {
  const base = name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Meeting';
  return `${base} - Transcript.${ext}`;
}
