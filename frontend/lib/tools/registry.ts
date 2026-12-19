/**
 * Every one-step tool in one list, so each is reachable the same four ways
 * (reports/Free tools strategy for creator SaaS.md section 4): the Tools hub
 * (/dashboard/tools), ⌘K, the quick actions on every recording (Library row
 * menu and the take page) and Drop a file. Adobe Express's Quick Actions
 * (pick a task, give a file, get a result; the same actions on a file's
 * menu) and Descript's grouped AI tools are the references.
 * Ids match the server (backend services/tools/toolRules.ts). Pure, for
 * __checks__/tools.check.mjs.
 */

export type ToolId = 'transcript' | 'clips' | 'captions' | 'clean-audio' | 'chapters' | 'translate';
export type ToolTab = 'transcript' | 'moments' | 'overview';

export interface Tool {
  id: ToolId;
  /** Short name on the hub card and in menus. */
  label: string;
  /** One line under it: what you get. */
  line: string;
  /** ⌘K, with no recording chosen ("Transcribe a file"). */
  verb: string;
  /** ⌘K and menus on a recording, `{name}` = its name ("Transcribe {name}"). */
  onRecording: string;
  /** Words people type for it, including "can Cue ..." questions. */
  keywords: string;
  /** The take page tab the result lands on. */
  tab: ToolTab;
  /** Lucide icon name, mapped in components/tape/tools/ToolIcon.tsx. */
  icon: 'FileText' | 'Scissors' | 'Captions' | 'AudioLines' | 'ListOrdered' | 'Languages';
}

export const TOOLS: readonly Tool[] = [
  { id: 'transcript', label: 'Transcript', line: 'Every word, with times and speakers. Search it, copy it, download it.', verb: 'Transcribe a file', onRecording: 'Transcribe {name}', keywords: 'transcribe transcription text speech to text words dictation notes doc docx txt', tab: 'transcript', icon: 'FileText' },
  { id: 'clips', label: 'Make clips', line: 'The best moments as short vertical clips, ready to post.', verb: 'Make clips from a file', onRecording: 'Make clips from {name}', keywords: 'clips shorts reels tiktok moments highlights viral cut vertical repurpose', tab: 'moments', icon: 'Scissors' },
  { id: 'captions', label: 'Captions', line: 'Subtitle files (SRT, VTT) from the transcript, or burned into a clip.', verb: 'Add captions to a file', onRecording: 'Add captions to {name}', keywords: 'captions subtitles srt vtt closed captions cc burn in', tab: 'transcript', icon: 'Captions' },
  { id: 'clean-audio', label: 'Clean audio', line: 'Less noise and echo, voices levelled for podcast or video.', verb: 'Clean audio of a file', onRecording: 'Clean audio of {name}', keywords: 'clean audio enhance remove background noise removal denoise hiss hum echo loudness level studio sound podcast', tab: 'overview', icon: 'AudioLines' },
  { id: 'chapters', label: 'Chapters and show notes', line: 'Chapters, titles, a description and show notes from what was said.', verb: 'Chapters and show notes for a file', onRecording: 'Chapters and show notes for {name}', keywords: 'chapters timestamps show notes description title summary blog newsletter youtube', tab: 'transcript', icon: 'ListOrdered' },
  { id: 'translate', label: 'Translate', line: 'The transcript in another language, with subtitles and an AI voice.', verb: 'Translate a file', onRecording: 'Translate {name}', keywords: 'translate translation language spanish french german hindi dub dubbing subtitles foreign', tab: 'transcript', icon: 'Languages' },
];

export const toolById = (id: string | null | undefined): Tool | undefined => TOOLS.find((t) => t.id === id);

/** Words that make a question but say nothing about the tool ("can Cue ...", "how do I ..."). */
const FILLER = new Set(['can', 'cue', 'do', 'does', 'i', 'how', 'to', 'a', 'an', 'the', 'my', 'it', 'is', 'there', 'way', 'you', 'me', 'help', 'with', 'for', 'of', 'from', 'make', 'get', 'want', 'what', 'where', 'please', 'file', 'video', 'audio', 'recording', 'this']);

/** The words of a search that matter: lower case, punctuation and question filler dropped. All filler = the words as typed. */
export function searchWords(q: string): string[] {
  const words = q.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter(Boolean);
  const kept = words.filter((w) => !FILLER.has(w));
  return kept.length ? kept : words;
}

/** Does text hold every word (a word matches a start of any word in the text, so "transcri" finds "transcribe"). */
export function matches(text: string, words: string[]): boolean {
  const hay = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return words.every((w) => hay.some((h) => h.startsWith(w) || (w.length > 4 && w.startsWith(h) && h.length > 3)));
}

const toolText = (t: Tool): string => `${t.label} ${t.line} ${t.verb} ${t.keywords}`;

/** The hub's search box and ⌘K's answers: tools that fit what was typed, all when nothing was. */
export function findTools(q: string): Tool[] {
  const words = searchWords(q);
  if (!words.length) return [...TOOLS];
  return TOOLS.filter((t) => matches(toolText(t), words));
}

/** Reads as a question about what Cue can do ("can Cue add subtitles?", "how do I transcribe"). */
export const isQuestion = (q: string): boolean => /^\s*(can|does|how|is there|could|will)\b/i.test(q) || /\?\s*$/.test(q);

export interface ToolCommand { id: string; label: string; hint?: string; href: string; keywords: string; tool: ToolId }

/** ⌘K commands for every tool, with no recording chosen: they open the hub on that tool (pick a recording or drop a file). */
export function toolCommands(): ToolCommand[] {
  return TOOLS.map((t) => ({ id: `tool-${t.id}`, label: t.verb, hint: 'Tool', href: toolHref(t.id), keywords: `tool ${t.label} ${t.keywords}`, tool: t.id }));
}

/** ⌘K answers to "can Cue ...": "Yes: Make clips" for each tool that fits. */
export function helpAnswers(q: string): ToolCommand[] {
  if (!isQuestion(q)) return [];
  return findTools(q).map((t) => ({ id: `answer-${t.id}`, label: `Yes, Cue can: ${t.label}`, hint: t.line, href: toolHref(t.id), keywords: `${q} ${t.keywords}`, tool: t.id }));
}

export interface RecordingRef { key: string; id: string; name: string }

/** The quick actions on one recording (Library row menu, take page, ⌘K on the take page). */
export function recordingActions(r: RecordingRef): Array<{ id: string; label: string; tool: ToolId; keywords: string }> {
  return TOOLS.map((t) => ({ id: `rec-${t.id}-${r.id}`, label: t.onRecording.replace('{name}', r.name || 'this recording'), tool: t.id, keywords: `tool ${t.label} ${t.keywords}` }));
}

/** The hub, opened on a tool (and Drop a file when `drop`). */
export function toolHref(tool?: ToolId, drop = false): string {
  const q = [tool ? `tool=${tool}` : '', drop ? 'drop=1' : ''].filter(Boolean).join('&');
  return `/dashboard/tools${q ? `?${q}` : ''}`;
}

/** Where a tool's result is: the take page on its tab, with `tool` so the page brings that part into view. */
export function resultHref(r: { key: string; id: string }, tool: ToolId): string {
  const t = toolById(tool);
  const tab = t && t.tab !== 'overview' ? `&tab=${t.tab}` : '';
  return `/dashboard/library/${encodeURIComponent(r.key)}?take=${r.id}${tab}&tool=${tool}`;
}

/** An added file with no session is listed as rec-<id> (backend services/library). */
export const uploadKey = (recordingId: string): string => `rec-${recordingId}`;
