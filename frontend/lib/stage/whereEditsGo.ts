/**
 * Where a scene edit made in the studio's editor shows. Every save is on the
 * stage at once (backend services/stageState.ts onAirVersion): the scene on
 * stage changes for everyone, the lined-up next scene (Studio Mode) changes
 * in its preview, and any other scene shows its edits when it is switched to.
 * Pure, so the wording is checked (lib/stage/__checks__/where-edits-go.check.mjs).
 */

export interface WhereInput {
  sceneId: string;
  sceneName: string;
  /** The scene on stage now. */
  onStageId: string | null;
  onStageName: string | null;
  /** Studio Mode's lined-up next scene. */
  nextId: string | null;
  /** A stream or the finished show is going out. */
  onAir: boolean;
}

export interface WhereLine { where: 'stage' | 'next' | 'other'; text: string }

export function whereEditsGo(i: WhereInput): WhereLine {
  if (i.sceneId === i.onStageId) {
    return { where: 'stage', text: i.onAir ? 'On air now. Changes go out right away.' : 'On stage now. Changes show on stage right away.' };
  }
  if (i.nextId && i.sceneId === i.nextId) return { where: 'next', text: 'Lined up next. Changes show in the preview right away.' };
  const now = i.onStageName ? `${i.onStageName} is on stage. ` : '';
  return { where: 'other', text: `${now}Changes to ${i.sceneName} show when you switch to it.` };
}
