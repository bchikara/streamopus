'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { timecode } from '@/lib/edit/timeline';
import { placeTake, planTake, retakePlan, takeName, type TakePlan } from '@/lib/edit/voiceover';
import { isReachable, onReachability } from '@/lib/net/reachability';
import { logger } from '@/lib/logger';
import type { Editor } from '../editor';
import { uploadFiles } from '../sound/library';
import { SOUND_PANEL } from '../sound/ops';
import { listMics, MIC_PROBLEM, openMic, savePreferredMic, stopStream, type Mic, type MicProblem } from './mic';
import { TakeRecorder, type StopReason, type TakeResult } from './takeRecorder';
import { voiceJournal, type JournalTake } from './voiceJournal';

/**
 * Recording a voiceover in the editor: one session per page, outside React,
 * so switching side panels mid-take does not stop it (the Sound panel's card,
 * the timeline's Voiceover button and the countdown over the preview all read
 * this one state).
 *
 * Flow (iMovie, Camtasia, Clipchamp and Descript's Editor Recorder agree on
 * it): open the mic (picker and level meter), choose what you hear, Record ->
 * 3-2-1 -> the edit plays from the playhead (or the selection to replace)
 * while you talk -> Stop (button, Space or Esc) -> the take is uploaded
 * through the Sound library's own upload (sound/library.ts uploadFiles, the
 * server makes it an M4A) and becomes a sound row where it was recorded.
 * Retake records the last take again and puts the new file in its row.
 * The edit's sound is muted while recording unless you choose otherwise:
 * through speakers it would be recorded too (iMovie's "Mute project",
 * Camtasia's "Mute timeline during recording", the echo CapCut users report).
 */

export type Phase = 'idle' | 'opening' | 'ready' | 'countdown' | 'recording' | 'saving';
export type Monitor = 'mute' | 'low' | 'on';
export interface Problem { kind: MicProblem | 'lost' | 'upload' | 'empty' | 'record'; text: string }
interface Pending { blob: Blob; plan: TakePlan; lead: number; name: string; journalId: string; retakeOf?: string }
export interface VoiceState {
  phase: Phase; count: number; seconds: number; waiting: boolean;
  mics: Mic[]; micId: string | null; stream: MediaStream | null;
  monitor: Monitor; replace: boolean; problem: Problem | null;
  /** The take a Retake records again (in this edit). */
  last: { editId: string; soundId: string } | null;
  /** A take whose upload failed: kept here (and in the journal) to try again. */
  failed: Pending | null;
  /** A take left in the browser by an earlier visit. */
  recovered: { take: JournalTake; blob: Blob } | null;
  /** The plan of the take recording now (for the timeline and the preview). */
  plan: TakePlan | null;
}

const MONITOR_KEY = 'cue:voiceover-monitor';
export const MONITOR_LEVEL: Record<Monitor, number> = { mute: 0, low: 0.25, on: 1 };
const readMonitor = (): Monitor => { try { const v = localStorage.getItem(MONITOR_KEY); return v === 'low' || v === 'on' ? v : 'mute'; } catch { return 'mute'; } };

let state: VoiceState = { phase: 'idle', count: 0, seconds: 0, waiting: false, mics: [], micId: null, stream: null, monitor: 'mute', replace: false, problem: null, last: null, failed: null, recovered: null, plan: null };
const subs = new Set<() => void>();
const set = (patch: Partial<VoiceState>) => { state = { ...state, ...patch }; for (const fn of subs) fn(); };
const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
const read = () => state;

/** The editor the session works for (the newest render's, so the document is current). */
let editor: Editor | null = null;
let recorder: TakeRecorder | null = null;
let countdown = 0;
let offline: (() => void) | null = null;
let checkedEdit: string | null = null;
/** The row being recorded again (held silent while it is). */
let retaking: string | null = null;
const holdOf = () => (state.plan && retaking ? [retaking] : []);

export function useVoiceover(): VoiceState { return useSyncExternalStore(subscribe, read, read); }

/** Keeps the session working for this editor; when the editor closes, a take stops (kept in the journal) and the mic is let go. */
export function useVoiceoverEditor(e: Editor): void {
  useEffect(() => { bindEditor(e); });
  const id = e.editId;
  useEffect(() => () => detachEditor(id), [id]);
}
export const voiceState = (): VoiceState => state;

/** Called by the editor's components after every render with the current editor (useVoiceoverEditor). */
function bindEditor(e: Editor): void {
  editor = e;
  if (checkedEdit !== e.editId) {
    checkedEdit = e.editId;
    if (state.monitor !== readMonitor()) set({ monitor: readMonitor() });
    void voiceJournal.find(e.editId).then((found) => { if (found && !busy()) set({ recovered: found }); });
  }
}

const busy = () => state.phase === 'countdown' || state.phase === 'recording' || state.phase === 'saving';
const say = (text: string) => editor?.store.say(text);

async function refreshMics(): Promise<void> { set({ mics: await listMics() }); }

function onDeviceChange(): void { void refreshMics(); }

/** Opens the microphone (or another one). The level meter and picker show once it is open. */
export async function openMicrophone(id: string | null = state.micId): Promise<boolean> {
  if (busy()) return false;
  set({ phase: 'opening', problem: null });
  const r = await openMic(id);
  if ('problem' in r) { set({ phase: 'idle', stream: null, problem: { kind: r.problem, text: MIC_PROBLEM[r.problem] } }); void refreshMics(); return false; }
  stopStream(state.stream);
  if (r.id) savePreferredMic(r.id);
  for (const t of r.stream.getAudioTracks()) t.addEventListener('ended', () => { if (state.stream === r.stream && state.phase === 'ready') set({ stream: null, phase: 'idle', problem: { kind: 'lost', text: MIC_PROBLEM.lost } }); });
  navigator.mediaDevices.removeEventListener?.('devicechange', onDeviceChange);
  navigator.mediaDevices.addEventListener?.('devicechange', onDeviceChange);
  set({ phase: 'ready', stream: r.stream, micId: r.id, problem: null });
  await refreshMics();
  return true;
}

/** Lets go of the microphone (the browser's recording light goes off). */
export function closeMicrophone(): void {
  if (busy()) return;
  stopStream(state.stream);
  navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
  set({ phase: 'idle', stream: null });
}

export function setMonitor(m: Monitor): void {
  try { localStorage.setItem(MONITOR_KEY, m); } catch { /* this visit only */ }
  set({ monitor: m });
  if (state.phase === 'recording' || state.phase === 'countdown') editor?.player.monitor(MONITOR_LEVEL[m], holdOf());
}

export function setReplaceChoice(on: boolean): void { set({ replace: on }); }

/** Where the next take goes, or why it cannot be recorded (said in the status line). */
function nextPlan(e: Editor, retake: boolean): TakePlan | null {
  const doc = e.store.base();
  const old = retake && state.last?.editId === e.editId ? doc.sounds.find((s) => s.id === state.last?.soundId) : undefined;
  if (retake && !old) { say('That take is no longer in the edit. Record a new one.'); return null; }
  const range = e.selection?.kind === 'range' ? { from: e.selection.from, to: e.selection.to } : null;
  const plan = old ? retakePlan(doc, old) : planTake(doc, e.player.time, range, state.replace && range !== null);
  if ('problem' in plan) { say(plan.problem); return null; }
  return plan;
}

/** Record (or record the last take again): mic, 3-2-1, then the take. */
export async function record(retake = false): Promise<void> {
  const e = editor;
  if (!e || busy()) return;
  if (!state.stream && !(await openMicrophone())) return;
  const plan = nextPlan(e, retake);
  if (!plan) return;
  retaking = retake ? state.last?.soundId ?? null : null;
  e.show(SOUND_PANEL);
  e.player.pause();
  e.player.seek(plan.at);
  e.player.monitor(MONITOR_LEVEL[state.monitor], retaking ? [retaking] : []);
  set({ phase: 'countdown', count: 3, seconds: 0, waiting: false, plan, problem: null });
  window.clearInterval(countdown);
  countdown = window.setInterval(() => {
    if (state.count > 1) { set({ count: state.count - 1 }); return; }
    window.clearInterval(countdown);
    begin(plan);
  }, 1000);
  addKeys();
}

/** The countdown reached zero: the recorder and the player start. */
function begin(plan: TakePlan): void {
  const e = editor;
  const stream = state.stream;
  if (!e || !stream) { finishSession(); return; }
  const name = retaking ? (e.store.base().sounds.find((s) => s.id === retaking)?.name ?? takeName(e.store.base())) : takeName(e.store.base());
  const journalId = `v${Date.now().toString(36)}`;
  const meta: JournalTake = { id: journalId, editId: e.editId, name, plan, mime: '', startedAt: Date.now(), lead: 0, ...(retaking ? { retakeOf: retaking } : {}) };
  recorder = new TakeRecorder(stream, e.player, plan, journalId, {
    tick: (seconds, waiting) => { if (seconds !== state.seconds || waiting !== state.waiting) set({ seconds, waiting }); },
    done: (r) => { void taken(r, { ...meta }); },
  });
  try {
    recorder.start();
    void voiceJournal.begin({ ...meta, mime: recorder.mime });
    set({ phase: 'recording', count: 0 });
  } catch (error) {
    logger.warn('voiceover: could not start recording', { error: String(error) });
    recorder = null;
    finishSession();
    set({ problem: { kind: 'record', text: 'This browser could not start recording. Try Chrome, Edge, Firefox or Safari.' } });
  }
  window.addEventListener('beforeunload', holdPage);
  window.addEventListener('pagehide', leftPage);
}

/** Stop (the Stop button, Space or Esc). During the countdown it cancels. */
export function stop(reason: StopReason = 'stop'): void {
  if (state.phase === 'countdown') { window.clearInterval(countdown); finishSession(); say('Recording cancelled'); return; }
  recorder?.stop(reason);
}

function finishSession(): void {
  removeKeys();
  window.removeEventListener('beforeunload', holdPage);
  window.removeEventListener('pagehide', leftPage);
  editor?.player.monitor(1, []);
  set({ phase: state.stream ? 'ready' : 'idle', count: 0, plan: null, waiting: false });
}

const STOPPED: Partial<Record<StopReason, string>> = {
  lost: 'Your microphone stopped. What was recorded up to then is kept.',
  full: 'That take reached the longest a take can be (about 45 minutes) and was stopped. It is kept.',
};

/** The recorder has finished: keep the take if anything was recorded. */
async function taken(r: TakeResult, meta: JournalTake): Promise<void> {
  recorder = null;
  const lost = r.reason === 'lost';
  if (lost) { stopStream(state.stream); set({ stream: null }); }
  finishSession();
  if (r.reason === 'left') return;
  if (r.blob.size < 1000 || r.seconds < 0.3) {
    void voiceJournal.finish(meta.id);
    set({ problem: { kind: lost ? 'lost' : 'empty', text: lost ? MIC_PROBLEM.lost : 'Nothing was recorded. Try again, a little longer.' } });
    return;
  }
  if (STOPPED[r.reason]) set({ problem: { kind: lost ? 'lost' : 'record', text: STOPPED[r.reason] as string } });
  await save({ blob: r.blob, plan: meta.plan, lead: r.lead, name: meta.name, journalId: meta.id, ...(meta.retakeOf ? { retakeOf: meta.retakeOf } : {}) });
}

const extOf = (mime: string) => (mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm');

/** Uploads the take through the Sound library and puts it in the edit. A failure keeps it for Try again. */
async function save(p: Pending): Promise<void> {
  const e = editor;
  if (!e) return;
  set({ phase: 'saving', failed: null });
  const file = new File([p.blob], `${p.name}.${extOf(p.blob.type)}`, { type: p.blob.type || 'audio/webm' });
  await uploadFiles([file], (sound, message) => {
    set({ phase: state.stream ? 'ready' : 'idle' });
    if (!sound) { failedUpload(p, message); return; }
    const now = editor ?? e;
    const made = placeTake(now.store.base(), p.plan, { src: sound.src, name: p.name, duration: sound.duration }, p.lead, p.retakeOf);
    void voiceJournal.finish(p.journalId);
    if (!made) { say('The take was saved to your sounds, but the edit has no room for it here. Add it from Your sounds.'); return; }
    now.store.commit(made.doc, p.retakeOf ? `Recorded ${p.name} again` : `Recorded ${p.name}`);
    now.select({ kind: 'sound', id: made.id });
    set({ last: { editId: now.editId, soundId: made.id }, problem: state.problem?.kind === 'upload' ? null : state.problem });
    now.store.say(`${p.name} added at ${timecode(p.plan.at)}${p.plan.replace ? ', the people are muted under it' : ''}. Retake records it again.`);
  });
}

function failedUpload(p: Pending, message?: string): void {
  const away = !isReachable();
  set({ failed: p, problem: { kind: 'upload', text: away ? 'You are offline. The take is kept and will upload when you are back.' : `${message ?? 'The take could not be uploaded.'} It is kept: try again.` } });
  offline?.();
  offline = onReachability((up) => { if (up && state.failed === p) { offline?.(); offline = null; void save(p); } });
}

export function retryUpload(): void { if (state.failed && !busy()) void save(state.failed); }

/** The take left from an earlier visit: put it in the edit, or forget it. */
export function addRecovered(): void {
  const r = state.recovered;
  if (!r || busy()) return;
  set({ recovered: null });
  void save({ blob: r.blob, plan: r.take.plan, lead: r.take.lead, name: r.take.name, journalId: r.take.id, ...(r.take.retakeOf ? { retakeOf: r.take.retakeOf } : {}) });
}

export function discardRecovered(): void {
  const r = state.recovered;
  if (!r) return;
  set({ recovered: null });
  void voiceJournal.finish(r.take.id);
}

export function dismissProblem(): void { set({ problem: null }); }

/** Space or Esc stops (or cancels the countdown); the editor's own keys wait meanwhile. */
function onKey(ev: KeyboardEvent): void {
  if (ev.key !== ' ' && ev.key !== 'Escape') return;
  ev.preventDefault();
  ev.stopPropagation();
  stop();
}
function addKeys(): void { window.addEventListener('keydown', onKey, true); }
function removeKeys(): void { window.removeEventListener('keydown', onKey, true); }

/** Leaving mid-take: the browser asks first; if they leave, the journal keeps what was recorded. */
function holdPage(ev: BeforeUnloadEvent): void { ev.preventDefault(); ev.returnValue = ''; }
function leftPage(): void { recorder?.stop('left'); }

/** The editor is closing (another page in the app): a take stops and stays in the journal; the mic is let go. */
function detachEditor(editId: string): void {
  if (editor?.editId !== editId) return;
  window.clearInterval(countdown);
  recorder?.stop('left');
  recorder = null;
  removeKeys();
  window.removeEventListener('beforeunload', holdPage);
  window.removeEventListener('pagehide', leftPage);
  stopStream(state.stream);
  offline?.();
  offline = null;
  editor = null;
  checkedEdit = null;
  set({ phase: 'idle', stream: null, count: 0, plan: null, waiting: false, recovered: null, failed: null, problem: null });
}

export const describeTake = (s: VoiceState): string => (s.plan ? `${timecode(s.plan.at)}${s.plan.replace ? ` to ${timecode(s.plan.until)}` : ''}` : '');
