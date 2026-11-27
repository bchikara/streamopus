import mongoose from 'mongoose';
import ChatMessage from '../models/ChatMessage';
import Participant from '../models/Participant';
import UserSessionScript from '../models/UserSessionScript';
import Marker from '../models/Marker';
import Meeting from '../models/Meeting';
import MeetingAsk from '../models/MeetingAsk';
import { StreamReport } from '../models/StreamReport';
import { ViewerStats } from '../models/ViewerStats';
import { deleteInteract } from './interactStore';
import { deleteBoards } from './whiteboardStore';
import { deleteWebinarsOf } from './webinarService';

/**
 * Everything a session (booking) owns besides its own document: studio chat,
 * the participant rows (names, emails, devices), markers pressed during its
 * takes, everyone's personal scripts for it, polls and Q&A, whiteboards,
 * meeting transcripts, the registration page with its registrants and
 * certificates, stream health reports and viewer numbers. Used when the host deletes one
 * session (controllers/sessionController.ts) and with the account
 * (services/accountDeletion.ts). Recordings made in the session live in the
 * show and are not touched here.
 */
export async function purgeSessionData(sessionIds: Array<string | mongoose.Types.ObjectId>): Promise<void> {
  const ids = sessionIds.map(String).filter((id) => mongoose.Types.ObjectId.isValid(id));
  if (!ids.length) return;
  const oids = ids.map((id) => new mongoose.Types.ObjectId(id));
  await Promise.all([
    ChatMessage.deleteMany({ sessionId: { $in: oids } }),
    Participant.deleteMany({ sessionId: { $in: oids } }),
    UserSessionScript.deleteMany({ sessionId: { $in: oids } }),
    Marker.deleteMany({ sessionId: { $in: oids } }),
    Meeting.deleteMany({ sessionId: { $in: oids } }),
    MeetingAsk.deleteMany({ sessionId: { $in: oids } }),
    StreamReport.deleteMany({ sessionId: { $in: ids } }),
    ViewerStats.deleteMany({ sessionId: { $in: ids } }),
    deleteInteract(ids),
    deleteBoards(ids),
    deleteWebinarsOf({ sessionId: { $in: oids } }),
  ]);
}
