import type { Server, Socket } from 'socket.io';
import type { StageState } from './stageState';
import { guestStageView } from './stageView';

/**
 * Presenter windows (/studio/<id>/presenter): a second tab of the host, a
 * producer or a guest presenter showing the current and next slide, notes and
 * a timer. The tab does not take a seat in the studio (no presence, no
 * camera); it joins studio:<id>:presenter and gets the stage state with the
 * same projection its role gets in the studio (services/stageView.ts).
 */

export const presenterRoom = (sessionId: string): string => `studio:${sessionId}:presenter`;

type Role = 'host' | 'producer' | 'guest';
interface PresenterData { userId?: string; presenterOf?: Record<string, Role> }

export function markPresenterTab(socket: Pick<Socket, 'data' | 'join'>, sessionId: string, role: Role): void {
  const data = socket.data as PresenterData;
  data.presenterOf = { ...(data.presenterOf ?? {}), [sessionId]: role };
  void socket.join(presenterRoom(sessionId));
}

/** What one presenter tab receives: the crew's full state, a guest's own projection. */
export function presenterView(state: StageState, data: unknown): StageState {
  const d = (data ?? {}) as PresenterData;
  const role = d.presenterOf?.[state.sessionId];
  const me = String(d.userId ?? '');
  // A tab opened as producer gets the guest's projection once the seat changed to guest,
  // even on a server instance that never saw the change (the stage lists the producers).
  const crew = role === 'host' || (role === 'producer' && (state.producers ?? []).includes(me));
  return crew ? state : guestStageView(state, me);
}

export async function emitPresenterStage(io: Server, state: StageState): Promise<void> {
  const sockets = await io.in(presenterRoom(state.sessionId)).fetchSockets();
  for (const s of sockets) s.emit('stage-state', presenterView(state, s.data));
}
