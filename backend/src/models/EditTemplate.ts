import mongoose, { Schema, Document } from 'mongoose';
import type { TemplateLook } from '../utils/editTemplateSchema';

/**
 * An edit template a person saved ("Save as template" in the editor's Templates panel): the look of
 * an edit, never its content (utils/editTemplateSchema.ts). `projectId` set: kept for that show only;
 * null: offered in every show. `from`: the built-in it was copied from, if any.
 */
export interface IEditTemplate extends Document {
  userId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId | null;
  name: string;
  look: TemplateLook;
  from?: string;
  createdAt: Date;
  updatedAt: Date;
}

const EditTemplateSchema = new Schema<IEditTemplate>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  projectId: { type: Schema.Types.ObjectId, ref: 'Project', default: null },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  look: { type: Schema.Types.Mixed, required: true },
  from: { type: String, maxlength: 40 },
}, { timestamps: true });

EditTemplateSchema.index({ userId: 1, projectId: 1, updatedAt: -1 });

export const EditTemplate = mongoose.model<IEditTemplate>('EditTemplate', EditTemplateSchema);
