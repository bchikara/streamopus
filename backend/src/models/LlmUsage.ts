import mongoose, { Document, Schema } from 'mongoose';

/** One answered language-model call, billed to the user who asked (services/llm). */
export interface ILlmUsage extends Document {
  userId: mongoose.Types.ObjectId;
  /** What it was for: "metadata", "metadata-chunk". */
  feature: string;
  llmModel: string;
  inputTokens: number;
  outputTokens: number;
  /** Estimate from list prices (services/llm/pricing.ts), in US dollars. */
  costUsd: number;
  /** False for an unusable answer (refused, cut off, wrong shape): its cost is kept, but it never counts against the plan. */
  counted?: boolean;
  /** A usable answer waiting for the person to apply it (services/editAssist): counted then, under this key; never otherwise. */
  pending?: string;
  createdAt: Date;
}

const LlmUsageSchema = new Schema<ILlmUsage>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  feature: { type: String, required: true },
  llmModel: { type: String, required: true },
  inputTokens: { type: Number, required: true, default: 0 },
  outputTokens: { type: Number, required: true, default: 0 },
  costUsd: { type: Number, required: true, default: 0 },
  counted: { type: Boolean },
  pending: { type: String },
  createdAt: { type: Date, default: Date.now },
});

LlmUsageSchema.index({ userId: 1, createdAt: -1 });
LlmUsageSchema.index({ userId: 1, pending: 1 }, { partialFilterExpression: { pending: { $exists: true } } });

export const LlmUsage = mongoose.model<ILlmUsage>('LlmUsage', LlmUsageSchema);
