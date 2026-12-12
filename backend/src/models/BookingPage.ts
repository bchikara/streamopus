import mongoose, { Document, Schema } from 'mongoose';
import type { Question, WeeklyWindow } from '../utils/guestBookingRules';

/**
 * A show's guest booking page, /book/<slug> (tracker pod-guest-booking; rules
 * in utils/guestBookingRules.ts, services in services/guestBooking/). One per
 * show; owned by the person who made it, who must be able to edit the show.
 * The release is a pointer to one of the host's ReleaseForms: guests sign its
 * current version.
 */
export interface IBookingPage extends Document {
  userId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  slug: string;
  title: string;
  intro: string;
  /** Closed pages show "not taking bookings" and refuse new ones; bookings made stay. */
  open: boolean;
  timezone: string;
  durationMin: number;
  bufferMin: number;
  noticeHours: number;
  horizonDays: number;
  windows: WeeklyWindow[];
  questions: Question[];
  releaseFormId?: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const BookingPageSchema = new Schema<IBookingPage>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    slug: { type: String, required: true, maxlength: 60 },
    title: { type: String, required: true, maxlength: 80 },
    intro: { type: String, default: '', maxlength: 600 },
    open: { type: Boolean, default: true },
    timezone: { type: String, required: true, maxlength: 64 },
    durationMin: { type: Number, required: true },
    bufferMin: { type: Number, required: true },
    noticeHours: { type: Number, required: true },
    horizonDays: { type: Number, required: true },
    windows: { type: [{ _id: false, day: Number, from: String, to: String }], default: [] },
    questions: { type: [{ _id: false, id: String, label: String, kind: String, options: { type: [String], default: undefined }, required: Boolean }], default: [] },
    releaseFormId: { type: Schema.Types.ObjectId, ref: 'ReleaseForm', default: null },
  },
  { timestamps: true },
);

BookingPageSchema.index({ slug: 1 }, { unique: true });
BookingPageSchema.index({ projectId: 1 }, { unique: true });

export const BookingPage = mongoose.model<IBookingPage>('BookingPage', BookingPageSchema);
