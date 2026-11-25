/**
 * Is a composed program going out right now: a stream (an open StreamRun) or
 * the finished-show recording (a take with recordProgram, not audio-only)?
 * The same rule stageState's on-air pin uses; guests ask it before offering
 * "What viewers see" (controllers/programViewController.ts).
 */
export interface ProgramFacts { streamOpen: boolean; recordingActive?: boolean; recordProgram?: boolean; audioOnly?: boolean }

export function programOnAir(f: ProgramFacts): boolean {
  return f.streamOpen || (Boolean(f.recordingActive) && Boolean(f.recordProgram) && !f.audioOnly);
}
