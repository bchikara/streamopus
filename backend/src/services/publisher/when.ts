import mongoose from 'mongoose';
import { PostingSchedule } from '../../models/PostingSchedule';
import { zonedParts } from '../social/zonedTime';

/** "Tue 2 Dec 9:00 (Asia/Tokyo)" for log lines, in the workspace's posting time zone (UTC when none is set). */

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function whenLabel(at: Date, timeZone: string): string {
  const p = zonedParts(at.getTime(), timeZone);
  return `${DAYS[p.weekday]} ${p.day} ${MONTHS[p.month - 1]} ${p.hour}:${String(p.minute).padStart(2, '0')} (${timeZone})`;
}

export async function formatWhen(workspaceId: mongoose.Types.ObjectId, at: Date): Promise<string> {
  const s = await PostingSchedule.findOne({ workspaceId }).select('timeZone').lean<{ timeZone: string }>();
  return whenLabel(at, s?.timeZone ?? 'UTC');
}
