import type mongoose from 'mongoose';
import { Project } from '../../models/Project';
import type { IWebinar } from '../../models/Webinar';
import type { ISession } from '../../models/Session';
import type { IRegistrant } from '../../models/Registrant';
import { workspaceIdOfDoc } from '../activity';
import { emitEvent } from '../webhooks/emit';
import type { ContactFacts, ContactStatus } from '../../utils/crmRules';
import type { WebhookEvent } from '../../utils/webhookRules';

/**
 * The generic outbound option of webinar CRM sync: the same changes go to the
 * workspace's signed webhooks (Settings > Developer, services/webhooks/), for
 * any CRM or automation tool Cue has no connector for. Only when the host
 * turned "Send to webhooks" on for this webinar. One event per registrant and
 * status (the event id is derived from both, so a repeat sends nothing).
 * The body carries the registrant's own answers: the receiving endpoint is
 * the host's, the same people who can read the registrant table.
 */

export const STATUS_EVENT: Record<ContactStatus, WebhookEvent> = {
  registered: 'webinar.registered', attended: 'webinar.attended', replay: 'webinar.replay_viewed', 'no-show': 'webinar.no_show',
};

type RegLean = Pick<IRegistrant, 'email' | 'name' | 'answers' | 'createdAt'> & { _id: mongoose.Types.ObjectId };

async function workspaceOf(session: ISession): Promise<mongoose.Types.ObjectId | null> {
  const show = session.projectId ? await Project.findById(session.projectId).select('userId workspaceId').lean<{ userId?: unknown; workspaceId?: unknown }>() : null;
  return workspaceIdOfDoc(show ?? { userId: session.userId });
}

export async function emitWebinarEvent(session: ISession, w: IWebinar, r: RegLean, status: ContactStatus, f: ContactFacts): Promise<void> {
  const ws = await workspaceOf(session);
  await emitEvent(ws, STATUS_EVENT[status], `${String(r._id)}:${status}`, {
    webinar: { id: String(w._id), session_id: String(session._id), title: session.name },
    registrant: {
      id: String(r._id), email: r.email, name: r.name, status,
      registered_at: new Date(r.createdAt).toISOString(),
      live_minutes: Math.round(f.liveSec / 60), replay_minutes: Math.round(f.replaySec / 60),
      answers: (r.answers ?? []).map((a) => ({ field_id: a.fieldId, label: a.label, value: a.value })),
    },
  });
}
