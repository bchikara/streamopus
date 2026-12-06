import mongoose from 'mongoose';
import Session, { ISession } from '../../models/Session';
import User from '../../models/User';
import { SessionSeries } from '../../models/SessionSeries';
import { bookingSlot } from '../inviteEmail';
import { overallClips, showLengthSec, type PersonUpload } from '../../utils/recapRules';
import { repeatLabel } from '../../utils/recurrence';
import { clipsOf, recordedIds, streamOf, takesOf, uploadsOf } from './recapParts';

/**
 * The recap after a show (P1-1 "post-stop next action", roles audit #22):
 * how long it ran and who was there, whether each person's recording is safe
 * (with a live bar while it still uploads), where the clips are, how the
 * stream went, and the next date when the show repeats. For the host and
 * producers only (controllers/recapController.ts). Polled while anything is
 * still moving; `settled` says when the page can stop asking.
 */

export interface RecapPerson { id: string; name: string; role: 'host' | 'producer' | 'guest'; recorded: boolean; upload: PersonUpload | null }

async function peopleOf(session: ISession, recorded: Set<string>): Promise<Array<Omit<RecapPerson, 'upload'>>> {
  const host = await User.findById(session.userId).select('name').lean<{ name?: string }>();
  const list: Array<Omit<RecapPerson, 'upload'>> = [{ id: String(session.userId), name: host?.name || 'Host', role: 'host', recorded: recorded.has(String(session.userId)) }];
  for (const c of session.crew ?? []) {
    const id = String(c.userId);
    if (list.some((p) => p.id === id)) continue;
    list.push({ id, name: c.name, role: c.role, recorded: recorded.has(id) });
  }
  return list.slice(0, 60);
}

async function nextDate(session: ISession, now: number) {
  if (!session.seriesId) return null;
  const series = await SessionSeries.findById(session.seriesId).select('rule status').lean<{ rule: { freq: 'weekly' | 'biweekly' | 'monthly'; startDate: string }; status: string }>();
  const rows = await Session.find({ seriesId: session.seriesId, status: 'scheduled', _id: { $ne: session._id } }).select('date startTime endTime timezone name').lean<Array<Pick<ISession, '_id' | 'date' | 'startTime' | 'endTime' | 'timezone' | 'name'>>>();
  const ahead = rows.map((r) => ({ r, slot: bookingSlot(r.date, r.startTime, r.endTime, r.timezone) })).filter((x) => x.slot && x.slot.start > now).sort((a, b) => (a.slot?.start ?? 0) - (b.slot?.start ?? 0))[0];
  return {
    seriesId: String(session.seriesId), label: series ? repeatLabel(series.rule) : null,
    next: ahead?.slot ? { id: String(ahead.r._id), name: ahead.r.name, start: ahead.slot.start } : null,
  };
}

export async function sessionRecap(session: ISession, now = Date.now()) {
  const takes = await takesOf(session);
  const recorded = await recordedIds(session, takes);
  const people = await peopleOf(session, recorded);
  const uploads = await uploadsOf(session, people.filter((p) => p.recorded).map((p) => p.id), takes, now);
  const meeting = session.kind === 'meeting';
  const perTake = meeting ? [] : await clipsOf(takes);
  const clips = overallClips(perTake);
  const withUploads: RecapPerson[] = people.map((p) => ({ ...p, upload: uploads.get(p.id) ?? null }));
  const moving = withUploads.some((p) => p.upload && (p.upload.state === 'uploading' || p.upload.state === 'finishing'))
    || ['waiting-upload', 'transcribing', 'finding'].includes(clips.state);
  return {
    session: {
      id: String(session._id), name: session.name, kind: meeting ? 'meeting' : 'show', status: session.status,
      projectId: session.projectId ? String(session.projectId) : null,
      startedAt: session.startedAt ?? null, endedAt: session.endedAt ?? null,
      lengthSec: showLengthSec(session.startedAt, session.endedAt, takes.map((t) => t.duration)),
    },
    people: withUploads,
    takes: takes.map((t) => ({ id: String(t._id), name: t.name, durationSec: Math.round(t.duration || 0), status: t.status })),
    clips: { ...clips, takes: perTake },
    stream: await streamOf(String(session._id)),
    series: await nextDate(session, now),
    settled: !moving,
  };
}

export type SessionRecap = Awaited<ReturnType<typeof sessionRecap>>;

export const isRecapId = (id: unknown): id is string => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id);
