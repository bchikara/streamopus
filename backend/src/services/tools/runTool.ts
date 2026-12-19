import { Project, Recording } from '../../models/Project';
import { Transcript } from '../../models/Transcript';
import { addClipDetectionJob } from '../../queues/clipDetectionQueue';
import { enqueueEnhance } from '../../queues/audioEnhanceQueue';
import { configured } from '../aiProviders';
import { requestEnhance } from '../audioEnhance/store';
import { generateChaptersForRecording } from '../chapterService';
import { ownedRecording } from '../editSource';
import { startTranscription } from '../transcriptStart';
import { comingSoon } from '../../utils/comingSoon';
import { TOOL_TAB, toolMessage, toolStep, type ToolId, type ToolStep } from './toolRules';

/**
 * One press of a tool on a recording (POST /api/recordings/:id/tools/:tool),
 * the one server path behind the Tools hub, Drop a file, quick actions and
 * ⌘K. Every start reuses the existing one (transcript, clip detection,
 * chapters, audio enhance), so plan limits, AI minutes and "not set up" are
 * the same as the buttons on the recording page.
 */

export type ToolAnswer =
  | { ok: true; step: ToolStep; tab: string; message: string }
  | { ok: false; status: number; message: string; code?: string };

async function takeState(recordingId: string): Promise<{ hasTranscript: boolean; transcriptBusy: boolean }> {
  const [t, rec] = await Promise.all([
    Transcript.findOne({ recordingId }).select('words').lean<{ words?: unknown[] }>(),
    Recording.findById(recordingId).select('transcriptStatus').lean<{ transcriptStatus?: string }>(),
  ]);
  return { hasTranscript: Boolean(t?.words?.length), transcriptBusy: rec?.transcriptStatus === 'queued' || rec?.transcriptStatus === 'processing' };
}

async function start(step: ToolStep, recordingId: string, userId: string, audioOnly: boolean): Promise<ToolAnswer | null> {
  if (step === 'transcript') {
    const rec = await Recording.findById(recordingId);
    const project = rec ? await Project.findById(rec.projectId).select('userId').lean<{ userId?: unknown }>() : null;
    if (!rec || !project?.userId) return { ok: false, status: 404, message: 'Recording not found' };
    const started = await startTranscription(rec, String(project.userId));
    if (!started.ok && started.status !== 409) return { ok: false, status: started.status, message: started.message, ...(started.code ? { code: started.code } : {}) };
    return null;
  }
  if (step === 'clips') { await addClipDetectionJob(recordingId, userId); return null; }
  if (step === 'chapters') {
    const made = await generateChaptersForRecording(recordingId);
    // A list the owner edited is kept: the result is still on the page.
    if (!made.ok && made.reason !== 'edited') return { ok: false, status: 409, message: 'Make the transcript first. Chapters come from it.' };
    return null;
  }
  if (step === 'enhance') {
    if (!configured('enhance')) return { ok: false, status: 503, code: 'ai-unavailable', message: comingSoon('Audio enhance') };
    const owned = await ownedRecording(recordingId, userId, 'edit');
    if (!owned) return { ok: false, status: 404, message: 'Recording not found' };
    const target = audioOnly ? 'podcast' : 'video';
    const summary = await requestEnhance(owned, userId, target, () => enqueueEnhance(recordingId, target));
    if (summary.voices === 0) return { ok: false, status: 409, code: 'no-audio', message: 'This recording has no sound to clean yet.' };
  }
  return null;
}

export async function runTool(recordingId: string, userId: string, tool: ToolId): Promise<ToolAnswer> {
  const owned = await ownedRecording(recordingId, userId, 'edit');
  if (!owned) return { ok: false, status: 404, message: 'Recording not found' };
  const step = toolStep(tool, await takeState(recordingId));
  const refused = await start(step, recordingId, userId, Boolean(owned.audioOnly));
  if (refused) return refused;
  return { ok: true, step, tab: TOOL_TAB[tool], message: toolMessage(tool, step) };
}
